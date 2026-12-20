// The panel's client for the user's sj-rag server.
//
// Every call carries the key, is bounded by a timeout, and fails with an
// AssistError whose kind says what the panel should show: a key problem, a
// server that needs a restart onto new code, a home PC that is off, or a
// caller that simply gave up. Nothing here logs what is sent or received -
// drafts and answers go to the user's own server and nowhere else.
//
// /ask is read as a stream of server-sent events, and the reader is
// deliberately forgiving about framing. Servers from before the SSE header fix
// wrote their own status line into the body, so the stream can start with
// "HTTP/1.1 200 OK\r\n...\r\n\r\n"; they also mix \n and \r\n. Rather than
// parse SSE blocks, the reader takes it line by line: a line starting "data: "
// is one JSON event (sj-rag writes each event on a single line), and anything
// else is framing it can ignore.
import type {
  AskRequest,
  AssistConfig,
  AssistErrorInfo,
  AssistErrorKind,
  RagAnswer,
  RagEvent,
  RephraseRequest,
  RephraseResult,
  ServerCapabilities,
  SjRagClient,
} from "./types";
import { REQUIRED_FEATURES } from "./types";

/** Long enough for an agentic answer that searches several times. */
const ASK_TIMEOUT_MS = 240_000;
const REPHRASE_TIMEOUT_MS = 90_000;
/** The calls that do no generation: health, the key check, feedback. */
const QUICK_TIMEOUT_MS = 15_000;

const DATA_PREFIX = "data: ";

/** What every client method rejects with. */
export class AssistError extends Error {
  readonly info: AssistErrorInfo;

  constructor(info: AssistErrorInfo) {
    super(info.message);
    this.name = "AssistError";
    this.info = info;
  }

  get kind(): AssistErrorKind {
    return this.info.kind;
  }
}

const fail = (kind: AssistErrorKind, message: string, status?: number) =>
  new AssistError(status === undefined ? { kind, message } : { kind, message, status });

const outdated = () =>
  fail("outdated-server", "sj-rag is running old code. Restart it to update it.");

/**
 * A fetch with the call's timeout and the caller's signal folded into one
 * abort, remembering which of the two fired so the error can say so.
 */
interface CallControl {
  signal: AbortSignal;
  timedOut(): boolean;
  aborted(): boolean;
  done(): void;
}

function control(timeoutMs: number, callerSignal?: AbortSignal): CallControl {
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onCallerAbort = () => controller.abort();
  if (callerSignal?.aborted) controller.abort();
  else callerSignal?.addEventListener("abort", onCallerAbort, { once: true });

  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    aborted: () => Boolean(callerSignal?.aborted) && !timedOut,
    done: () => {
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", onCallerAbort);
    },
  };
}

/**
 * The error for anything thrown while a request was in flight. An abort is the
 * caller's or the timeout's, whichever fired; a TypeError from fetch is the
 * network; anything already typed passes through.
 */
function thrownError(error: unknown, call: CallControl, whileStreaming: boolean): AssistError {
  if (call.aborted()) return fail("aborted", "Stopped.");
  if (call.timedOut()) return fail("timeout", "sj-rag took too long to answer.");
  if (error instanceof AssistError) return error;
  if (whileStreaming) return fail("stream", "The answer stream broke off.");
  if (error instanceof TypeError) {
    return fail("unreachable", "Can't reach sj-rag. Is the server running?");
  }
  return fail("server", "Unexpected error talking to sj-rag.");
}

/** A non-2xx response as an error, with the server's own {error} text if any. */
async function responseError(response: Response): Promise<AssistError> {
  const { status } = response;
  if (status === 401) {
    return fail("unauthorized", "sj-rag rejected the API key.", status);
  }

  let text = "";
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body?.error === "string") text = body.error;
  } catch {
    // Not JSON, or no body: the status alone has to do.
  }
  return fail("server", text || `sj-rag answered ${status}.`, status);
}

async function readJson<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw fail("server", "sj-rag sent a response the panel can't read.", response.status);
  }
}

/**
 * Reads an SSE body to its done event, handing every event to `onEvent` as it
 * arrives. Resolves with the done event's answer; rejects on an error event, a
 * line that is not JSON, or a stream that ends without done.
 */
async function readAnswer(
  body: ReadableStream<Uint8Array>,
  onEvent: ((event: RagEvent) => void) | undefined
): Promise<RagAnswer> {
  const reader = body.getReader();
  // One decoder for the whole stream, so a multi-byte character split across
  // two chunks comes out whole.
  const decoder = new TextDecoder();
  let pending = "";

  const emit = (event: RagEvent) => {
    if (!onEvent) return;
    try {
      onEvent(event);
    } catch (error) {
      // A listener's bug must not read as a broken stream.
      console.warn("SJ Wizard: an sj-rag event listener threw.", error);
    }
  };

  /** One complete line: the answer if it was done, otherwise nothing. */
  const takeLine = (line: string): RagAnswer | null => {
    if (!line.startsWith(DATA_PREFIX)) return null;

    let event: RagEvent;
    try {
      event = JSON.parse(line.slice(DATA_PREFIX.length)) as RagEvent;
    } catch {
      throw fail("stream", "The answer stream was garbled.");
    }
    if (!event || typeof event !== "object" || typeof event.type !== "string") {
      throw fail("stream", "The answer stream was garbled.");
    }

    emit(event);
    if (event.type === "error") {
      throw fail("server", typeof event.text === "string" && event.text ? event.text : "sj-rag could not answer.");
    }
    if (event.type === "done") return toAnswer(event);
    return null;
  };

  try {
    for (;;) {
      const { value, done } = await reader.read();
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true });

      // Every line but the last is complete; the last waits for the next
      // chunk, unless there is none.
      const lines = pending.split(/\r?\n/);
      pending = done ? "" : (lines.pop() ?? "");
      for (const line of lines) {
        const answer = takeLine(line);
        if (answer) {
          void reader.cancel().catch(() => {});
          return answer;
        }
      }

      if (done) throw fail("stream", "The answer stream ended before the answer did.");
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  }
}

/**
 * The done event without its type tag. The fields are passed through as the
 * server sent them - answerBody in particular is never filled in from answer,
 * because answer carries the sources block that must not reach a customer.
 */
function toAnswer(event: { type: "done" } & RagAnswer): RagAnswer {
  return {
    id: event.id,
    answer: event.answer,
    answerBody: event.answerBody,
    internalNote: event.internalNote ?? null,
    sources: Array.isArray(event.sources) ? event.sources : [],
    noSource: event.noSource,
    timing: event.timing,
  };
}

export function createSjRagClient(config: AssistConfig): SjRagClient {
  const base = config.baseUrl.replace(/\/+$/, "");

  /**
   * One request, with the key, the timeout and the caller's signal. Resolves
   * with the response and the call's control once the response is ok; the
   * caller reads the body and then calls `done()`.
   */
  async function request(
    path: string,
    init: { method: "GET" | "POST"; body?: unknown; accept?: string },
    timeoutMs: number,
    callerSignal?: AbortSignal
  ): Promise<{ response: Response; call: CallControl }> {
    const call = control(timeoutMs, callerSignal);
    const headers: Record<string, string> = { "x-api-key": config.apiKey };
    if (init.body !== undefined) headers["content-type"] = "application/json";
    if (init.accept) headers.accept = init.accept;

    try {
      const response = await fetch(base + path, {
        method: init.method,
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: call.signal,
      });
      if (!response.ok) throw await responseError(response);
      return { response, call };
    } catch (error) {
      call.done();
      throw thrownError(error, call, false);
    }
  }

  /** A request whose whole JSON body is read inside the same timeout. */
  async function json<T>(
    path: string,
    init: { method: "GET" | "POST"; body?: unknown },
    timeoutMs: number,
    callerSignal?: AbortSignal
  ): Promise<T> {
    const { response, call } = await request(path, init, timeoutMs, callerSignal);
    try {
      return await readJson<T>(response);
    } catch (error) {
      throw thrownError(error, call, false);
    } finally {
      call.done();
    }
  }

  return {
    async health() {
      const body = await json<{ ok?: unknown; features?: unknown }>(
        "/health",
        { method: "GET" },
        QUICK_TIMEOUT_MS
      );
      const features = Array.isArray(body?.features)
        ? body.features.filter((f): f is string => typeof f === "string")
        : [];
      if (!REQUIRED_FEATURES.every((f) => features.includes(f))) throw outdated();
      return { ok: body.ok === true, features } satisfies ServerCapabilities;
    },

    async checkKey() {
      // GET /auth passes the same key gate as everything else and does nothing
      // behind it. A search stood in for it at first, and spent seconds in the
      // server's reranker on every "Test connection" - long enough to time out
      // on a server that had just started. A server without the route predates
      // it, which is the outdated case rather than a failure of the key.
      try {
        await json("/auth", { method: "GET" }, QUICK_TIMEOUT_MS);
      } catch (error) {
        if (error instanceof AssistError && error.info.status === 404) throw outdated();
        throw error;
      }
    },

    async ask({ question, history, signal, onEvent }: AskRequest) {
      const { response, call } = await request(
        "/ask?stream=1",
        { method: "POST", body: { question, history }, accept: "text/event-stream" },
        ASK_TIMEOUT_MS,
        signal
      );
      try {
        if (!response.body) throw fail("stream", "sj-rag sent no answer stream.");
        return await readAnswer(response.body, onEvent);
      } catch (error) {
        throw thrownError(error, call, true);
      } finally {
        call.done();
      }
    },

    async feedback(id, rating) {
      await json("/feedback", { method: "POST", body: { id, rating } }, QUICK_TIMEOUT_MS);
    },

    async rephrase({ text, target, style, instruction, signal }: RephraseRequest) {
      let body: { text?: unknown; timing?: { totalMs?: unknown } };
      try {
        body = await json(
          "/rephrase",
          { method: "POST", body: { text, target, style, instruction } },
          REPHRASE_TIMEOUT_MS,
          signal
        );
      } catch (error) {
        // A server from before /rephrase existed answers 404 for it.
        if (error instanceof AssistError && error.info.status === 404) throw outdated();
        throw error;
      }
      if (typeof body?.text !== "string") {
        throw fail("server", "sj-rag sent a response the panel can't read.");
      }
      const totalMs = typeof body.timing?.totalMs === "number" ? body.timing.totalMs : 0;
      return { text: body.text, timing: { totalMs } } satisfies RephraseResult;
    },
  };
}

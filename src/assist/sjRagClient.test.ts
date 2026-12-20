import { afterEach, describe, expect, it, vi } from "vitest";
import { AssistError, createSjRagClient } from "./sjRagClient";
import type { AssistErrorKind, RagEvent } from "./types";

// No server and no GPU in here: fetch is stubbed, and every response is built
// by hand. The SSE cases feed the reader the bytes a server actually writes,
// cut into chunks at every possible place, because where the network splits a
// stream is not something the reader gets to choose.

const BASE = "https://pc.tail1234.ts.net";
const KEY = "secret-key";

const client = () => createSjRagClient({ baseUrl: BASE + "/", apiKey: KEY });

const encoder = new TextEncoder();

const done = {
  type: "done",
  id: "a1",
  answer: "Du kan avboka i appen.\n\nKällor:\n- https://www.sj.se/avboka",
  answerBody: "Du kan avboka i appen.",
  internalNote: null,
  sources: [{ url: "https://www.sj.se/avboka", title: "Avboka", internal: false }],
  noSource: false,
  timing: { totalMs: 1234 },
};

/**
 * What a server from before the SSE header fix put in the body: its own status
 * line and headers, written as body text, then the events. The first event
 * sits right after the header block's blank line.
 */
const LEGACY_WIRE =
  "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: keep-alive\r\n\r\n" +
  'data: {"type":"status","text":"Söker i SJ-kunskapsbasen..."}\n\n' +
  'data: {"type":"search","query":"avboka","pages":[{"title":"Avboka","url":"https://www.sj.se/avboka"}]}\n\n' +
  'data: {"type":"status","text":"Hittade 1 källor: Avboka"}\n\n' +
  'data: {"type":"token","text":"Du kan avboka i appen."}\n\n' +
  `data: ${JSON.stringify(done)}\n\n`;

/**
 * A streaming body out of the given chunks. Like a real fetch body, it errors
 * when the request's signal aborts, and `hold` keeps it open after the last
 * chunk instead of closing it.
 */
function streamOf(chunks: Uint8Array[], signal?: AbortSignal | null, hold = false) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      if (!hold) controller.close();
      signal?.addEventListener("abort", () => {
        try {
          controller.error(new DOMException("aborted", "AbortError"));
        } catch {
          // Already closed.
        }
      });
    },
  });
}

/** Every way to cut the bytes in two. */
function everySplit(bytes: Uint8Array): Uint8Array[][] {
  const out: Uint8Array[][] = [];
  for (let i = 0; i <= bytes.length; i += 1) {
    out.push([bytes.slice(0, i), bytes.slice(i)]);
  }
  return out;
}

type FetchCall = { url: string; init: RequestInit };

/** Stubs fetch with a responder and records every call. */
function stubFetch(respond: (call: FetchCall) => Response | Promise<Response>) {
  const calls: FetchCall[] = [];
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    const call = { url, init };
    calls.push(call);
    return respond(call);
  });
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

/** A fetch that never answers on its own - only the signal ends it. */
function hangingFetch() {
  stubFetch(
    ({ init }) =>
      new Promise<Response>((_, reject) => {
        // Like fetch, an already-aborted signal rejects straight away.
        const abort = () => reject(new DOMException("aborted", "AbortError"));
        if (init.signal?.aborted) abort();
        else init.signal?.addEventListener("abort", abort);
      })
  );
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const sse = (text: string | Uint8Array[], signal?: AbortSignal | null, hold = false) =>
  new Response(
    streamOf(typeof text === "string" ? [encoder.encode(text)] : text, signal, hold),
    { status: 200, headers: { "content-type": "text/event-stream" } }
  );

/** The kind a rejected promise carries, failing loudly on an untyped error. */
async function kindOf(promise: Promise<unknown>): Promise<AssistErrorKind> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AssistError);
    return (error as AssistError).info.kind;
  }
  throw new Error("expected a rejection");
}

async function errorOf(promise: Promise<unknown>): Promise<AssistError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AssistError);
    return error as AssistError;
  }
  throw new Error("expected a rejection");
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("requests", () => {
  it("sends the key on every call, to the base URL without its trailing slash", async () => {
    const calls = stubFetch(({ url }) => {
      if (url.endsWith("/health")) return json({ ok: true, features: ["rephrase", "answerBody"] });
      if (url.includes("/ask")) return sse(`data: ${JSON.stringify(done)}\n\n`);
      if (url.endsWith("/rephrase")) return json({ text: "Hi!", timing: { totalMs: 5 } });
      return json({ ok: true });
    });
    const c = client();
    await c.health();
    await c.checkKey();
    await c.ask({ question: "q", history: [] });
    await c.feedback("a1", 1);
    await c.rephrase({ text: "Hej!", target: "en" });

    expect(calls.map((call) => call.url)).toEqual([
      `${BASE}/health`,
      `${BASE}/auth`,
      `${BASE}/ask?stream=1`,
      `${BASE}/feedback`,
      `${BASE}/rephrase`,
    ]);
    for (const call of calls) {
      expect((call.init.headers as Record<string, string>)["x-api-key"]).toBe(KEY);
    }
  });

  it("checks the key with GET /auth, which does no work behind the gate", async () => {
    const calls = stubFetch(() => json({ ok: true, keyRequired: true }));
    await client().checkKey();
    expect(calls[0].url).toBe(`${BASE}/auth`);
    expect(calls[0].init.method).toBe("GET");
    expect(calls[0].init.body).toBeUndefined();
  });

  it("reads a server without /auth as outdated, not as a bad key", async () => {
    stubFetch(() => new Response("{\"error\":\"not found\"}", { status: 404 }));
    await expect(client().checkKey()).rejects.toMatchObject({ info: { kind: "outdated-server" } });
  });

  it("sends the question, the history and the rating as the server takes them", async () => {
    const calls = stubFetch(({ url }) =>
      url.includes("/ask") ? sse(`data: ${JSON.stringify(done)}\n\n`) : json({ ok: true })
    );
    const history = [{ question: "Kan jag avboka?", answer: "Ja." }];
    await client().ask({ question: "Hur?", history });
    await client().feedback("a1", 0);

    expect(JSON.parse(String(calls[0].init.body))).toEqual({ question: "Hur?", history });
    expect((calls[0].init.headers as Record<string, string>).accept).toBe("text/event-stream");
    expect(JSON.parse(String(calls[1].init.body))).toEqual({ id: "a1", rating: 0 });
  });

  it("sends a rephrase with only the fields given", async () => {
    const calls = stubFetch(() => json({ text: "Hi there!", timing: { totalMs: 812 } }));
    const result = await client().rephrase({
      text: "Hej!",
      target: "en",
      style: "friendlier",
      instruction: "Keep it short.",
    });
    expect(result).toEqual({ text: "Hi there!", timing: { totalMs: 812 } });
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      text: "Hej!",
      target: "en",
      style: "friendlier",
      instruction: "Keep it short.",
    });

    await client().rephrase({ text: "Hej!", target: "sv" });
    expect(JSON.parse(String(calls[1].init.body))).toEqual({ text: "Hej!", target: "sv" });
  });

  it("returns the server's capabilities when it has every required feature", async () => {
    stubFetch(() => json({ ok: true, service: "sj-rag", features: ["answerBody", "rephrase", "x"] }));
    expect(await client().health()).toEqual({
      ok: true,
      features: ["answerBody", "rephrase", "x"],
    });
  });
});

describe("error typing", () => {
  it("reads a server without the new features as outdated", async () => {
    stubFetch(() => json({ ok: true, service: "sj-rag", index: true }));
    expect(await kindOf(client().health())).toBe("outdated-server");
    stubFetch(() => json({ ok: true, features: ["rephrase"] }));
    expect(await kindOf(client().health())).toBe("outdated-server");
  });

  it("reads a 404 on /rephrase as outdated", async () => {
    stubFetch(() => json({ message: "Route POST:/rephrase not found" }, 404));
    expect(await kindOf(client().rephrase({ text: "Hej", target: "en" }))).toBe("outdated-server");
  });

  it("reads 401 as unauthorized on every call", async () => {
    stubFetch(() => json({ error: "invalid or missing api key (x-api-key)" }, 401));
    const c = client();
    for (const call of [
      c.checkKey(),
      c.ask({ question: "q", history: [] }),
      c.feedback("a1", 1),
      c.rephrase({ text: "Hej", target: "en" }),
    ]) {
      const error = await errorOf(call);
      expect(error.info).toMatchObject({ kind: "unauthorized", status: 401 });
    }
  });

  it("carries the server's own error text on any other failure", async () => {
    stubFetch(() => json({ error: "server has no API key configured" }, 503));
    const error = await errorOf(client().rephrase({ text: "Hej", target: "en" }));
    expect(error.info).toEqual({
      kind: "server",
      message: "server has no API key configured",
      status: 503,
    });
    expect(error.kind).toBe("server");
    expect(error.message).toBe("server has no API key configured");
  });

  it("falls back to the status when the error body is not JSON", async () => {
    stubFetch(() => new Response("Bad Gateway", { status: 502 }));
    const error = await errorOf(client().feedback("a1", 1));
    expect(error.info).toMatchObject({ kind: "server", status: 502 });
    expect(error.info.message).toContain("502");
  });

  it("reads a network TypeError as unreachable", async () => {
    stubFetch(() => {
      throw new TypeError("Failed to fetch");
    });
    const c = client();
    expect(await kindOf(c.health())).toBe("unreachable");
    expect(await kindOf(c.ask({ question: "q", history: [] }))).toBe("unreachable");
  });

  it("reads an unreadable success body as a server error", async () => {
    stubFetch(() => new Response("<html>", { status: 200 }));
    expect(await kindOf(client().health())).toBe("server");
    stubFetch(() => json({ nope: true }));
    expect(await kindOf(client().rephrase({ text: "Hej", target: "en" }))).toBe("server");
  });
});

describe("the answer stream", () => {
  const legacyBytes = encoder.encode(LEGACY_WIRE);

  it("reads the legacy wire bytes wherever they are split, first status included", async () => {
    for (const chunks of everySplit(legacyBytes)) {
      stubFetch(() => sse(chunks));
      const events: RagEvent[] = [];
      const answer = await client().ask({
        question: "Kan jag avboka?",
        history: [],
        onEvent: (event) => events.push(event),
      });

      expect(events.map((e) => e.type)).toEqual(["status", "search", "status", "token", "done"]);
      expect(events[0]).toEqual({ type: "status", text: "Söker i SJ-kunskapsbasen..." });
      expect(answer).toEqual({
        id: "a1",
        answer: done.answer,
        answerBody: "Du kan avboka i appen.",
        internalNote: null,
        sources: done.sources,
        noSource: false,
        timing: { totalMs: 1234 },
      });
    }
  });

  it("reads the legacy bytes arriving one at a time", async () => {
    const chunks = Array.from(legacyBytes, (byte) => new Uint8Array([byte]));
    stubFetch(() => sse(chunks));
    const events: RagEvent[] = [];
    await client().ask({ question: "q", history: [], onEvent: (e) => events.push(e) });
    expect(events[0]).toEqual({ type: "status", text: "Söker i SJ-kunskapsbasen..." });
    expect(events).toHaveLength(5);
  });

  it("reads CRLF framing, split anywhere", async () => {
    const wire =
      'data: {"type":"status","text":"Söker..."}\r\n\r\n' +
      ": a comment line\r\n" +
      "event: message\r\n" +
      `data: ${JSON.stringify(done)}\r\n\r\n`;
    for (const chunks of everySplit(encoder.encode(wire))) {
      stubFetch(() => sse(chunks));
      const events: RagEvent[] = [];
      const answer = await client().ask({ question: "q", history: [], onEvent: (e) => events.push(e) });
      expect(events.map((e) => e.type)).toEqual(["status", "done"]);
      expect(answer.id).toBe("a1");
    }
  });

  it("takes a done line that ends the stream without a newline", async () => {
    stubFetch(() => sse(`data: ${JSON.stringify(done)}`));
    expect((await client().ask({ question: "q", history: [] })).id).toBe("a1");
  });

  it("fills in no answerBody the server did not send", async () => {
    const { answerBody: _dropped, internalNote: _note, ...old } = done;
    stubFetch(() => sse(`data: ${JSON.stringify(old)}\n\n`));
    const answer = await client().ask({ question: "q", history: [] });
    expect(answer.answerBody).toBeUndefined();
    expect(answer.internalNote).toBeNull();
  });

  it("reads a stream that ends without done as a stream error", async () => {
    stubFetch(() => sse('data: {"type":"status","text":"Söker..."}\n\ndata: {"type":"token","text":"Du"}\n\n'));
    const events: RagEvent[] = [];
    const error = await errorOf(
      client().ask({ question: "q", history: [], onEvent: (e) => events.push(e) })
    );
    expect(error.info.kind).toBe("stream");
    expect(events).toHaveLength(2);
  });

  it("reads an empty body as a stream error", async () => {
    stubFetch(() => sse(""));
    expect(await kindOf(client().ask({ question: "q", history: [] }))).toBe("stream");
  });

  it("reads a garbled data line as a stream error", async () => {
    stubFetch(() => sse('data: {"type":"status","te\n\n'));
    expect(await kindOf(client().ask({ question: "q", history: [] }))).toBe("stream");
  });

  it("reads an error event as a server error with its text", async () => {
    stubFetch(() =>
      sse('data: {"type":"status","text":"Söker..."}\n\ndata: {"type":"error","text":"vLLM is down"}\n\n')
    );
    const events: RagEvent[] = [];
    const error = await errorOf(
      client().ask({ question: "q", history: [], onEvent: (e) => events.push(e) })
    );
    expect(error.info).toEqual({ kind: "server", message: "vLLM is down" });
    expect(events.map((e) => e.type)).toEqual(["status", "error"]);
  });

  it("keeps reading when a listener throws", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    stubFetch(() => sse(LEGACY_WIRE));
    const answer = await client().ask({
      question: "q",
      history: [],
      onEvent: () => {
        throw new Error("listener bug");
      },
    });
    expect(answer.id).toBe("a1");
  });
});

describe("abort and timeout", () => {
  it("rejects with aborted when the caller aborts mid-stream", async () => {
    stubFetch(({ init }) =>
      sse([encoder.encode('data: {"type":"status","text":"Söker..."}\n\n')], init.signal, true)
    );
    const caller = new AbortController();
    const events: RagEvent[] = [];
    const asking = client().ask({
      question: "q",
      history: [],
      signal: caller.signal,
      onEvent: (event) => {
        events.push(event);
        caller.abort();
      },
    });
    expect(await kindOf(asking)).toBe("aborted");
    expect(events).toHaveLength(1);
  });

  it("aborts the fetch itself when the caller aborts before the response", async () => {
    hangingFetch();
    const caller = new AbortController();
    const asking = client().rephrase({ text: "Hej", target: "en", signal: caller.signal });
    caller.abort();
    expect(await kindOf(asking)).toBe("aborted");
    const init = vi.mocked(fetch).mock.calls[0][1] as RequestInit;
    expect(init.signal?.aborted).toBe(true);
  });

  it("does not start when the caller has already aborted", async () => {
    hangingFetch();
    const caller = new AbortController();
    caller.abort();
    expect(await kindOf(client().ask({ question: "q", history: [], signal: caller.signal }))).toBe(
      "aborted"
    );
  });

  it("times an ask out after 240 s", async () => {
    vi.useFakeTimers();
    hangingFetch();
    let settled = false;
    const asking = client().ask({ question: "q", history: [] });
    const kind = kindOf(asking).finally(() => {
      settled = true;
    });

    await vi.advanceTimersByTimeAsync(239_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await kind).toBe("timeout");
  });

  it("times an ask out while the stream is open, not only before the response", async () => {
    vi.useFakeTimers();
    stubFetch(({ init }) =>
      sse([encoder.encode('data: {"type":"status","text":"Söker..."}\n\n')], init.signal, true)
    );
    const kind = kindOf(client().ask({ question: "q", history: [] }));
    await vi.advanceTimersByTimeAsync(240_000);
    expect(await kind).toBe("timeout");
  });

  it("times a rephrase out after 90 s", async () => {
    vi.useFakeTimers();
    hangingFetch();
    let settled = false;
    const kind = kindOf(client().rephrase({ text: "Hej", target: "en" })).finally(() => {
      settled = true;
    });

    await vi.advanceTimersByTimeAsync(89_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await kind).toBe("timeout");
  });

  it("leaves no timer behind once a call is done", async () => {
    vi.useFakeTimers();
    stubFetch(() => json({ text: "Hi", timing: { totalMs: 1 } }));
    await client().rephrase({ text: "Hej", target: "en" });
    expect(vi.getTimerCount()).toBe(0);
  });
});

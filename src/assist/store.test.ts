// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import {
  applyBudget,
  createAssistStore,
  followUpHistory,
  MAX_QUESTION_CHARS,
  MAX_THREADS,
  MAX_THREADS_BYTES,
  MAX_TURNS_PER_THREAD,
  useAssistStore,
  type AssistStoreDeps,
  type StorageLike,
} from "./store";
import { AssistError } from "./sjRagClient";
import { ComposerError } from "../sync/cxoneTab";
import type {
  AskRequest,
  AssistConfig,
  AssistStore,
  ComposerSnapshot,
  RagAnswer,
  RephraseRequest,
  RephraseResult,
  ReplaceChatTextResponse,
  SjRagClient,
  Thread,
  Turn,
} from "./types";

// The store is tested through fakes of everything it reaches: a client whose
// every call is a promise the test settles, a composer bridge that records what
// it was asked, and a chrome.storage.local stand-in that can be slowed down or
// made to fail. No network, no chrome, no CXone.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const THREADS_KEY = "sjw:ragThreads";
const DRAFT_KEY = "sjw:assistDraft";

// --- fakes -----------------------------------------------------------------

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets every pending promise callback run. The fakes never use timers. */
const flush = async () => {
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
};

function fakeStorage(initial: Record<string, unknown> = {}) {
  const data: Record<string, unknown> = structuredClone(initial);
  /** Every value written, in order, per key. */
  const writes: Array<Record<string, unknown>> = [];
  let hold: Deferred<void> | null = null;
  let failing = false;
  let getGate: Promise<void> | null = null;
  const area: StorageLike & { get: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn> } = {
    get: vi.fn(async (key: string) => {
      if (getGate) await getGate;
      return key in data ? { [key]: structuredClone(data[key]) } : {};
    }),
    set: vi.fn(async (items: Record<string, unknown>) => {
      const copy = structuredClone(items);
      writes.push(copy);
      if (hold) await hold.promise;
      if (failing) throw new Error("QUOTA_BYTES quota exceeded");
      Object.assign(data, copy);
    }),
  };
  return {
    area,
    data,
    writes,
    /** Keeps every write from finishing until the returned release is called. */
    holdWrites() {
      hold = deferred<void>();
      const current = hold;
      return () => {
        hold = null;
        current.resolve();
      };
    },
    /** Keeps the hydrate read from finishing until release is called. */
    holdReads() {
      const gate = deferred<void>();
      getGate = gate.promise;
      return () => {
        getGate = null;
        gate.resolve();
      };
    },
    fail(on: boolean) {
      failing = on;
    },
    threadWrites: () => writes.filter((w) => THREADS_KEY in w).map((w) => w[THREADS_KEY] as Thread[]),
  };
}

function fakeClient() {
  const asks: Array<AskRequest & { reply: Deferred<RagAnswer> }> = [];
  const rephrases: Array<RephraseRequest & { reply: Deferred<RephraseResult> }> = [];
  const feedback: Array<[string, number]> = [];
  const client: SjRagClient & { health: ReturnType<typeof vi.fn> } = {
    health: vi.fn(async () => ({ ok: true, features: ["rephrase", "answerBody"] })),
    checkKey: vi.fn(async () => {}),
    ask(request) {
      const reply = deferred<RagAnswer>();
      asks.push({ ...request, reply });
      // Like the real client: a caller's abort rejects with `aborted`.
      request.signal?.addEventListener("abort", () =>
        reply.reject(new AssistError({ kind: "aborted", message: "Stopped." }))
      );
      return reply.promise;
    },
    async feedback(id, rating) {
      feedback.push([id, rating]);
    },
    rephrase(request) {
      const reply = deferred<RephraseResult>();
      rephrases.push({ ...request, reply });
      request.signal?.addEventListener("abort", () =>
        reply.reject(new AssistError({ kind: "aborted", message: "Stopped." }))
      );
      return reply.promise;
    },
  };
  return { client, asks, rephrases, feedback };
}

function fakeBridge() {
  let snapshot: ComposerSnapshot = { tabId: 7, contactNo: "123456", text: "hej jag vill ha hjälp" };
  let readError: unknown = null;
  let replaceAnswer: ReplaceChatTextResponse | Error | null = null;
  const replaced: Array<{ snapshot: ComposerSnapshot; payload: string }> = [];
  const inserted: string[] = [];
  const bridge = {
    read: vi.fn(async () => {
      if (readError) throw readError;
      return { ...snapshot };
    }),
    replace: vi.fn(async (s: ComposerSnapshot, payload: string) => {
      replaced.push({ snapshot: s, payload });
      if (replaceAnswer instanceof Error) throw replaceAnswer;
      return replaceAnswer ?? { success: true as const, text: payload };
    }),
    insert: vi.fn(async (text: string) => {
      inserted.push(text);
      return true;
    }),
  };
  return {
    bridge,
    replaced,
    inserted,
    setDraft(next: Partial<ComposerSnapshot>) {
      snapshot = { ...snapshot, ...next };
    },
    failRead(error: unknown) {
      readError = error;
    },
    answerReplace(answer: ReplaceChatTextResponse | Error) {
      replaceAnswer = answer;
    },
  };
}

const CONFIG: AssistConfig = { baseUrl: "https://pc.tail1234.ts.net", apiKey: "k-1" };

function setup(
  options: {
    stored?: Record<string, unknown>;
    config?: AssistConfig | null;
    permitted?: boolean;
  } = {}
) {
  const storage = fakeStorage(options.stored);
  const fc = fakeClient();
  const fb = fakeBridge();
  let config = options.config === undefined ? CONFIG : options.config;
  let permitted = options.permitted ?? true;
  const configListeners = new Set<(c: AssistConfig | null) => void>();
  const permissionListeners = new Set<() => void>();
  let id = 0;
  const clipboard: string[] = [];
  const createClient = vi.fn((_c: AssistConfig) => fc.client);

  const deps: Partial<AssistStoreDeps> = {
    getConfig: async () => config,
    subscribeConfig: (l) => {
      configListeners.add(l);
      return () => configListeners.delete(l);
    },
    hasPermission: async () => permitted,
    subscribePermissions: (l) => {
      permissionListeners.add(l);
      return () => permissionListeners.delete(l);
    },
    createClient,
    bridge: fb.bridge,
    storage: () => storage.area,
    writeClipboard: async (text) => {
      clipboard.push(text);
    },
    newId: () => `id-${++id}`,
    now: () => 1_000 + id,
  };
  const store = createAssistStore(deps);
  return {
    store,
    storage,
    ...fc,
    ...fb,
    clipboard,
    createClient,
    setConfig(next: AssistConfig | null) {
      config = next;
      configListeners.forEach((l) => l(next));
    },
    setPermitted(next: boolean) {
      permitted = next;
      permissionListeners.forEach((l) => l());
    },
  };
}

/** Subscribes (which hydrates and checks the server) and lets it settle. */
async function started(env: ReturnType<typeof setup>) {
  env.store.subscribe(() => {});
  await flush();
  return env;
}

const answer = (id: string, extra: Partial<RagAnswer> = {}): RagAnswer => ({
  id,
  answer: `Svar ${id}\n\nKällor:\n- https://www.sj.se/x`,
  answerBody: `Svar ${id}`,
  internalNote: null,
  sources: [],
  noSource: false,
  timing: { totalMs: 5 },
  ...extra,
});

const turn = (id: string, status: Turn["status"], extra: Partial<Turn> = {}): Turn => ({
  id,
  question: `Fråga ${id}`,
  status,
  askedAt: 1,
  ...(status === "done" ? { result: answer(id) } : {}),
  ...extra,
});

const thread = (id: string, turns: Turn[], createdAt = 1): Thread => ({ id, createdAt, turns });

const onlyTurn = (store: AssistStore, index = 0) => store.getState().threads[index].turns.at(-1)!;

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

// --- server status ---------------------------------------------------------

describe("server status", () => {
  it("is unconfigured without a config", async () => {
    const env = await started(setup({ config: null }));
    expect(env.store.getState().server.status).toBe("unconfigured");
    expect(env.createClient).not.toHaveBeenCalled();
  });

  it("is no-permission when Chrome has not granted the host", async () => {
    const env = await started(setup({ permitted: false }));
    expect(env.store.getState().server.status).toBe("no-permission");
    expect(env.createClient).not.toHaveBeenCalled();
  });

  it("is up once health answers with the features", async () => {
    const env = await started(setup());
    expect(env.createClient).toHaveBeenCalledWith(CONFIG);
    expect(env.store.getState().server.status).toBe("up");
  });

  it("is outdated when the server lacks the features, down when unreachable", async () => {
    const env = setup();
    env.client.health.mockRejectedValueOnce(
      new AssistError({ kind: "outdated-server", message: "Restart it." })
    );
    await started(env);
    expect(env.store.getState().server).toEqual({ status: "outdated", detail: "Restart it." });

    env.client.health.mockRejectedValueOnce(
      new AssistError({ kind: "unreachable", message: "Can't reach sj-rag." })
    );
    await env.store.checkServer();
    expect(env.store.getState().server).toEqual({ status: "down", detail: "Can't reach sj-rag." });
  });

  it("re-checks when the config or the permission changes", async () => {
    const env = await started(setup({ permitted: false }));
    expect(env.store.getState().server.status).toBe("no-permission");

    env.setPermitted(true);
    await flush();
    expect(env.store.getState().server.status).toBe("up");

    env.setConfig(null);
    await flush();
    expect(env.store.getState().server.status).toBe("unconfigured");

    env.setConfig({ ...CONFIG, apiKey: "k-2" });
    await flush();
    expect(env.store.getState().server.status).toBe("up");
    expect(env.createClient).toHaveBeenLastCalledWith({ ...CONFIG, apiKey: "k-2" });
  });

  it("fails an ask with the reason when there is no client", async () => {
    const env = await started(setup({ config: null }));
    env.store.ask("Kan jag avboka?");
    await flush();
    expect(onlyTurn(env.store).status).toBe("error");
    expect(onlyTurn(env.store).error?.kind).toBe("unconfigured");
  });
});

// --- threads ---------------------------------------------------------------

describe("budget", () => {
  it("keeps at most 30 threads, evicting the oldest", () => {
    const threads = Array.from({ length: MAX_THREADS + 3 }, (_, i) =>
      thread(`t${i}`, [turn(`u${i}`, "done")], i)
    );
    const { threads: kept, dropped } = applyBudget(threads);
    expect(kept).toHaveLength(MAX_THREADS);
    expect(kept[0].id).toBe("t3");
    expect(dropped).toEqual(["u0", "u1", "u2"]);
  });

  it("keeps a waiting thread over an older idle one", () => {
    const threads = Array.from({ length: MAX_THREADS + 1 }, (_, i) =>
      thread(`t${i}`, [turn(`u${i}`, i === 0 ? "pending" : "done")], i)
    );
    const { threads: kept } = applyBudget(threads);
    expect(kept.map((t) => t.id)).toContain("t0");
    expect(kept.map((t) => t.id)).not.toContain("t1");
  });

  it("keeps the last 20 turns of a thread", () => {
    const turns = Array.from({ length: MAX_TURNS_PER_THREAD + 2 }, (_, i) => turn(`u${i}`, "done"));
    const { threads: kept, dropped } = applyBudget([thread("t", turns)]);
    expect(kept[0].turns).toHaveLength(MAX_TURNS_PER_THREAD);
    expect(kept[0].turns[0].id).toBe("u2");
    expect(dropped).toEqual(["u0", "u1"]);
  });

  it("evicts the oldest threads until the serialized total fits in 1 MB", () => {
    const big = "x".repeat(300_000);
    const threads = Array.from({ length: 5 }, (_, i) =>
      thread(`t${i}`, [turn(`u${i}`, "done", { result: answer(`u${i}`, { answer: big }) })], i)
    );
    const { threads: kept } = applyBudget(threads);
    expect(new TextEncoder().encode(JSON.stringify(kept)).length).toBeLessThanOrEqual(
      MAX_THREADS_BYTES
    );
    expect(kept.map((t) => t.id)).toEqual(["t2", "t3", "t4"]);
  });

  it("caps a question at 2000 characters", async () => {
    const env = await started(setup());
    env.store.ask("a".repeat(MAX_QUESTION_CHARS + 50));
    expect(onlyTurn(env.store).question).toHaveLength(MAX_QUESTION_CHARS);
    await flush();
    expect(env.asks[0].question).toHaveLength(MAX_QUESTION_CHARS);
  });

  it("evicts the oldest thread when a 31st question is asked, and writes that", async () => {
    const stored = Array.from({ length: MAX_THREADS }, (_, i) =>
      thread(`t${i}`, [turn(`u${i}`, "done")], i)
    );
    const env = await started(setup({ stored: { [THREADS_KEY]: stored } }));
    env.store.ask("Ny fråga");
    await flush();
    const written = env.storage.threadWrites().at(-1)!;
    expect(written).toHaveLength(MAX_THREADS);
    expect(written[0].id).toBe("t1");
    expect(written.at(-1)!.turns[0].question).toBe("Ny fråga");
  });
});

describe("hydrate", () => {
  it("turns a pending turn into stopped", async () => {
    const stored = [
      thread("t1", [turn("u1", "done"), turn("u2", "pending", { progress: "Söker…" })]),
    ];
    const env = await started(setup({ stored: { [THREADS_KEY]: stored } }));
    const [done, stopped] = env.store.getState().threads[0].turns;
    expect(done.status).toBe("done");
    expect(stopped.status).toBe("stopped");
    expect(stopped.progress).toBeUndefined();
  });

  it("drops what does not look like a thread", async () => {
    const stored = [null, { id: 3 }, thread("t1", [turn("u1", "done")]), { id: "t2", turns: [] }];
    const env = await started(setup({ stored: { [THREADS_KEY]: stored } }));
    expect(env.store.getState().threads.map((t) => t.id)).toEqual(["t1"]);
  });

  it("keeps a question asked before the read came back, after the stored ones", async () => {
    const env = setup({ stored: { [THREADS_KEY]: [thread("old", [turn("u1", "done")])] } });
    const release = env.storage.holdReads();
    env.store.subscribe(() => {});
    env.store.ask("Tidig fråga");
    await flush();
    // Nothing is written over the stored threads before they are read.
    expect(env.storage.threadWrites()).toHaveLength(0);
    release();
    await flush();
    const ids = env.store.getState().threads.map((t) => t.id);
    expect(ids[0]).toBe("old");
    expect(ids).toHaveLength(2);
    expect(env.storage.threadWrites().at(-1)!.map((t) => t.id)).toEqual(ids);
  });
});

describe("ask", () => {
  it("writes the question the moment it is asked, before any answer", async () => {
    const env = await started(setup());
    env.store.ask("Kan jag avboka?");
    await flush();
    expect(env.asks).toHaveLength(1);
    const first = env.storage.threadWrites()[0];
    expect(first).toHaveLength(1);
    expect(first[0].turns[0]).toMatchObject({ question: "Kan jag avboka?", status: "pending" });
  });

  it("does not lose the start write behind a slow earlier write, and coalesces the rest", async () => {
    const env = await started(setup());
    const release = env.storage.holdWrites();
    env.store.ask("Första");
    await flush();
    env.store.ask("Andra");
    env.store.ask("Tredje");
    await flush();
    // One write in flight; the other two asks wait as a single next write.
    expect(env.storage.threadWrites()).toHaveLength(1);
    release();
    await flush();
    const writes = env.storage.threadWrites();
    expect(writes).toHaveLength(2);
    expect(writes[1].map((t) => t.turns[0].question)).toEqual(["Första", "Andra", "Tredje"]);
    expect(env.storage.data[THREADS_KEY]).toEqual(writes[1]);
  });

  it("shows progress, then the answer, and writes the completion", async () => {
    const env = await started(setup());
    env.store.ask("Kan jag avboka?");
    await flush();
    env.asks[0].onEvent?.({ type: "status", text: "Tänker…" });
    expect(onlyTurn(env.store).progress).toBe("Tänker…");
    env.asks[0].onEvent?.({ type: "search", query: "avboka", pages: [] });
    expect(onlyTurn(env.store).progress).toBe("Söker: avboka");

    env.asks[0].reply.resolve(answer("a1"));
    await flush();
    const done = onlyTurn(env.store);
    expect(done.status).toBe("done");
    expect(done.result?.id).toBe("a1");
    expect(done.progress).toBeUndefined();
    expect((env.storage.data[THREADS_KEY] as Thread[])[0].turns[0].status).toBe("done");
  });

  it("marks a failed turn with its error", async () => {
    const env = await started(setup());
    env.store.ask("Kan jag avboka?");
    await flush();
    env.asks[0].reply.reject(new AssistError({ kind: "server", message: "vLLM is down" }));
    await flush();
    expect(onlyTurn(env.store)).toMatchObject({
      status: "error",
      error: { kind: "server", message: "vLLM is down" },
    });
  });

  it("stop aborts the request and marks the turn stopped", async () => {
    const env = await started(setup());
    env.store.ask("Kan jag avboka?");
    await flush();
    env.store.stop(onlyTurn(env.store).id);
    expect(env.asks[0].signal?.aborted).toBe(true);
    expect(onlyTurn(env.store).status).toBe("stopped");
    await flush();
    expect(onlyTurn(env.store).status).toBe("stopped");
    expect((env.storage.data[THREADS_KEY] as Thread[])[0].turns[0].status).toBe("stopped");
  });
});

describe("follow-up", () => {
  it("sends the thread's last 4 done turns with the raw answer", async () => {
    const turns = [
      turn("u1", "done"),
      turn("u2", "done"),
      turn("u3", "error"),
      turn("u4", "done"),
      turn("u5", "stopped"),
      turn("u6", "done"),
      turn("u7", "done"),
    ];
    const env = await started(setup({ stored: { [THREADS_KEY]: [thread("t1", turns)] } }));
    env.store.followUp("t1", "Och om tåget är försenat?");
    await flush();
    expect(env.asks[0].history).toEqual(
      ["u2", "u4", "u6", "u7"].map((id) => ({
        question: `Fråga ${id}`,
        answer: `Svar ${id}\n\nKällor:\n- https://www.sj.se/x`,
      }))
    );
    expect(env.store.getState().threads[0].turns).toHaveLength(8);
  });

  it("is refused while the thread already waits on an answer", async () => {
    const env = await started(setup());
    env.store.ask("Kan jag avboka?");
    await flush();
    const threadId = env.store.getState().threads[0].id;
    env.store.followUp(threadId, "Och sen?");
    await flush();
    expect(env.asks).toHaveLength(1);
    expect(env.store.getState().threads[0].turns).toHaveLength(1);
  });

  it("history is empty for a new question", async () => {
    const env = await started(setup());
    env.store.ask("Kan jag avboka?");
    await flush();
    expect(env.asks[0].history).toEqual([]);
    expect(followUpHistory(thread("t", [turn("u", "pending")]))).toEqual([]);
  });
});

describe("clearThreads", () => {
  it("aborts an in-flight ask, and its late answer never brings the thread back", async () => {
    const env = await started(setup());
    env.store.ask("Kan jag avboka?");
    await flush();
    env.asks[0].onEvent?.({ type: "status", text: "Tänker…" });
    env.store.clearThreads();
    expect(env.asks[0].signal?.aborted).toBe(true);

    // A server that ignores the abort and answers anyway changes nothing.
    env.asks[0].onEvent?.({ type: "status", text: "Nästan klar" });
    env.asks[0].reply.resolve(answer("late"));
    await flush();
    expect(env.store.getState().threads).toEqual([]);
    expect(env.storage.data[THREADS_KEY]).toEqual([]);
  });

  it("wins over a write that was still running", async () => {
    const env = await started(setup());
    const release = env.storage.holdWrites();
    env.store.ask("Kan jag avboka?");
    await flush();
    env.store.clearThreads();
    release();
    await flush();
    expect(env.storage.threadWrites().at(-1)).toEqual([]);
    expect(env.storage.data[THREADS_KEY]).toEqual([]);
  });

  it("keeps stored threads gone when it runs before they were read", async () => {
    const env = setup({ stored: { [THREADS_KEY]: [thread("old", [turn("u1", "done")])] } });
    const release = env.storage.holdReads();
    env.store.subscribe(() => {});
    env.store.clearThreads();
    release();
    await flush();
    expect(env.store.getState().threads).toEqual([]);
    expect(env.storage.data[THREADS_KEY]).toEqual([]);
  });

  it("lets a new question asked after the clear land", async () => {
    const env = await started(setup());
    env.store.ask("Före");
    await flush();
    env.store.clearThreads();
    env.store.ask("Efter");
    await flush();
    env.asks[1].reply.resolve(answer("a2"));
    await flush();
    expect(env.store.getState().threads).toHaveLength(1);
    expect(onlyTurn(env.store)).toMatchObject({ question: "Efter", status: "done" });
  });
});

describe("persistError", () => {
  it("is set when a write fails, keeps the data in memory, and clears on the next good write", async () => {
    const env = await started(setup());
    env.storage.fail(true);
    env.store.ask("Kan jag avboka?");
    await flush();
    expect(env.store.getState().persistError).toBeTruthy();
    expect(env.store.getState().threads).toHaveLength(1);

    env.storage.fail(false);
    env.asks[0].reply.resolve(answer("a1"));
    await flush();
    expect(env.store.getState().persistError).toBeNull();
  });

  it("never writes any key but its own two", async () => {
    const env = await started(setup({ stored: { "sjw:other": 1 } }));
    env.store.ask("Kan jag avboka?");
    env.store.setInput("Hej");
    await flush();
    const keys = new Set(env.storage.writes.flatMap((w) => Object.keys(w)));
    expect([...keys].sort()).toEqual([DRAFT_KEY, THREADS_KEY]);
    expect(env.storage.data["sjw:other"]).toBe(1);
  });
});

describe("rate", () => {
  it("sends the new rating, and 0 when the same rating is clicked again", async () => {
    const env = await started(
      setup({ stored: { [THREADS_KEY]: [thread("t1", [turn("u1", "done")])] } })
    );
    env.store.rate("u1", 1);
    await flush();
    expect(onlyTurn(env.store).rating).toBe(1);
    env.store.rate("u1", 1);
    await flush();
    expect(onlyTurn(env.store).rating).toBe(0);
    env.store.rate("u1", -1);
    env.store.rate("u1", 0);
    await flush();
    expect(env.feedback).toEqual([
      ["u1", 1],
      ["u1", 0],
      ["u1", -1],
      ["u1", 0],
    ]);
  });

  it("ignores a turn without an answer", async () => {
    const env = await started(
      setup({ stored: { [THREADS_KEY]: [thread("t1", [turn("u1", "error")])] } })
    );
    env.store.rate("u1", 1);
    await flush();
    expect(env.feedback).toEqual([]);
  });
});

describe("handoff", () => {
  it("puts answerBody (never answer) into the assist tab and switches to it", async () => {
    const env = await started(
      setup({ stored: { [THREADS_KEY]: [thread("t1", [turn("u1", "done")])] } })
    );
    env.store.setTarget("en");
    env.store.handoff("u1");
    const { tab, assist } = env.store.getState();
    expect(tab).toBe("assist");
    expect(assist.input).toBe("Svar u1");
    expect(assist.inputOrigin).toBe("rag");
    expect(assist.grab).toBeNull();
    expect(assist.targetPinned).toBe(false);
  });

  it("does nothing when answerBody is missing, with no fallback to answer", async () => {
    const legacy = turn("u1", "done", {
      result: { ...answer("u1"), answerBody: undefined as unknown as string },
    });
    const env = await started(
      setup({ stored: { [THREADS_KEY]: [thread("t1", [legacy])] } })
    );
    env.store.setInput("Mitt eget utkast");
    env.store.handoff("u1");
    expect(env.store.getState().tab).toBe("rag");
    expect(env.store.getState().assist.input).toBe("Mitt eget utkast");
  });
});

// --- assist ----------------------------------------------------------------

describe("target rule", () => {
  it("starts at sv and follows the text until the agent flips it", async () => {
    const env = await started(setup());
    const target = () => env.store.getState().assist.target;
    expect(target()).toBe("sv");

    env.store.setInput("Thank you for waiting, I will help you with the booking");
    expect(target()).toBe("en");
    // A line that says nothing keeps what was there.
    env.store.setInput("ABC123 14:05");
    expect(target()).toBe("en");
    env.store.setInput("Tack för att du väntade, jag hjälper dig");
    expect(target()).toBe("sv");

    env.store.setTarget("en");
    expect(env.store.getState().assist.targetPinned).toBe(true);
    env.store.setInput("Hej och tack för att du hör av dig");
    expect(target()).toBe("en");
  });

  it("is unpinned by grab, and follows the grabbed text", async () => {
    const env = await started(setup());
    env.store.setTarget("en");
    env.setDraft({ text: "hej jag vill ha hjälp med min bokning" });
    await env.store.grab();
    expect(env.store.getState().assist).toMatchObject({ target: "sv", targetPinned: false });
  });

  it("is unpinned by handoff and by clearAssist", async () => {
    const env = await started(
      setup({ stored: { [THREADS_KEY]: [thread("t1", [turn("u1", "done")])] } })
    );
    env.store.setTarget("en");
    env.store.handoff("u1");
    expect(env.store.getState().assist.targetPinned).toBe(false);
    env.store.setTarget("en");
    env.store.clearAssist();
    expect(env.store.getState().assist.targetPinned).toBe(false);
  });
});

describe("run", () => {
  it("sends a snapshot of the tab and keeps the result with it", async () => {
    const env = await started(setup());
    env.store.setInput("hej kan du hjälpa mig");
    env.store.setInstruction("  kort  ");
    env.store.run("shorter");
    expect(env.store.getState().assist.status).toBe("running");
    await flush();
    expect(env.rephrases[0]).toMatchObject({
      text: "hej kan du hjälpa mig",
      target: "sv",
      style: "shorter",
      instruction: "kort",
    });
    env.rephrases[0].reply.resolve({ text: "Hej! Kan du hjälpa mig?", timing: { totalMs: 3 } });
    await flush();
    expect(env.store.getState().assist).toMatchObject({
      status: "idle",
      style: "shorter",
      result: {
        text: "Hej! Kan du hjälpa mig?",
        request: {
          input: "hej kan du hjälpa mig",
          target: "sv",
          style: "shorter",
          instruction: "  kort  ",
          grabId: null,
        },
      },
    });
  });

  it("defaults to polish and shows an error inline", async () => {
    const env = await started(setup());
    env.store.setInput("hej");
    env.store.run();
    await flush();
    expect(env.rephrases[0].style).toBe("polish");
    env.rephrases[0].reply.reject(new AssistError({ kind: "timeout", message: "Too slow." }));
    await flush();
    expect(env.store.getState().assist).toMatchObject({
      status: "error",
      error: { kind: "timeout" },
      result: null,
    });
  });

  it("drops a result when the input changed while it ran", async () => {
    const env = await started(setup());
    env.store.setInput("hej");
    env.store.run();
    await flush();
    env.store.setInput("hej då");
    env.rephrases[0].reply.resolve({ text: "Hej!", timing: { totalMs: 1 } });
    await flush();
    expect(env.store.getState().assist).toMatchObject({ status: "idle", result: null });
  });

  it("drops a result when a new grab came in while it ran", async () => {
    const env = await started(setup());
    await env.store.grab();
    env.store.run();
    await flush();
    await env.store.grab(); // the same text, but a new read
    env.rephrases[0].reply.resolve({ text: "Hej!", timing: { totalMs: 1 } });
    await flush();
    expect(env.store.getState().assist.result).toBeNull();
  });

  it("drops a result when clearAssist ran, even for the same text", async () => {
    const env = await started(setup());
    env.store.setInput("hej");
    env.store.run();
    await flush();
    const request = env.rephrases[0];
    env.store.clearAssist();
    expect(request.signal?.aborted).toBe(true);
    env.store.setInput("hej");
    request.reply.resolve({ text: "Hej!", timing: { totalMs: 1 } });
    await flush();
    expect(env.store.getState().assist).toMatchObject({ status: "idle", result: null });
  });

  it("retry repeats the result's snapshot", async () => {
    const env = await started(setup());
    env.store.setInput("hej");
    env.store.run("friendlier");
    await flush();
    env.rephrases[0].reply.resolve({ text: "Hej!", timing: { totalMs: 1 } });
    await flush();
    env.store.setTarget("en");
    env.store.setInstruction("annat");
    env.store.retry();
    await flush();
    expect(env.rephrases[1]).toMatchObject({ text: "hej", target: "sv", style: "friendlier" });
    expect(env.rephrases[1].instruction).toBeUndefined();
  });

  it("retry after a failed run repeats the run that failed, not the result on screen", async () => {
    const env = await started(setup());
    env.store.setInput("hej");
    env.store.run();
    await flush();
    env.rephrases[0].reply.resolve({ text: "Hej!", timing: { totalMs: 1 } });
    await flush();
    env.store.run("shorter");
    await flush();
    env.rephrases[1].reply.reject(new AssistError({ kind: "timeout", message: "Too slow." }));
    await flush();
    expect(env.store.getState().assist).toMatchObject({ status: "error", result: { text: "Hej!" } });
    env.store.retry();
    await flush();
    expect(env.rephrases[2]).toMatchObject({ text: "hej", style: "shorter" });
  });

  it("retry sends nothing once the input was edited after the result", async () => {
    const env = await started(setup());
    await env.store.grab();
    env.store.run();
    await flush();
    env.rephrases[0].reply.resolve({ text: "Hej! Jag vill ha hjälp.", timing: { totalMs: 1 } });
    await flush();
    env.store.setInput("hej jag vill ha hjälp nu");
    env.store.retry();
    await flush();
    expect(env.rephrases).toHaveLength(1);
    expect(env.store.getState().assist.status).toBe("idle");
  });

  it("retry sends nothing once the input was edited after an error", async () => {
    const env = await started(setup());
    env.store.setInput("hej");
    env.store.run("shorter");
    await flush();
    env.rephrases[0].reply.reject(new AssistError({ kind: "timeout", message: "Too slow." }));
    await flush();
    env.store.setInput("hej då");
    env.store.retry();
    await flush();
    expect(env.rephrases).toHaveLength(1);
  });

  it("retry sends nothing after a new grab of the same text", async () => {
    const env = await started(setup());
    await env.store.grab();
    env.store.run();
    await flush();
    env.rephrases[0].reply.resolve({ text: "Hej!", timing: { totalMs: 1 } });
    await flush();
    await env.store.grab();
    env.store.retry();
    await flush();
    expect(env.rephrases).toHaveLength(1);
  });
});

describe("grab", () => {
  it("fills the input from the composer and remembers the read", async () => {
    const env = await started(setup());
    await env.store.grab();
    expect(env.store.getState().assist).toMatchObject({
      input: "hej jag vill ha hjälp",
      inputOrigin: "grabbed",
      grab: { tabId: 7, contactNo: "123456", text: "hej jag vill ha hjälp", grabId: expect.any(String) },
    });
  });

  it("rejects with the bridge's reason and leaves the tab alone", async () => {
    const env = await started(setup());
    env.store.setInput("mitt utkast");
    env.failRead(new ComposerError("ambiguous"));
    await expect(env.store.grab()).rejects.toMatchObject({ reason: "ambiguous" });
    expect(env.store.getState().assist.input).toBe("mitt utkast");
  });
});

describe("canReplace", () => {
  /** A grabbed draft, polished, with the result in place. */
  async function polished() {
    const env = await started(setup());
    await env.store.grab();
    env.store.run();
    await flush();
    env.rephrases[0].reply.resolve({ text: "Hej! Jag vill ha hjälp.", timing: { totalMs: 1 } });
    await flush();
    return env;
  }

  it("is true for a result of the current grab with nothing changed", async () => {
    const env = await polished();
    expect(env.store.canReplace()).toBe(true);
  });

  it("is false with no result", async () => {
    const env = await started(setup());
    await env.store.grab();
    expect(env.store.canReplace()).toBe(false);
  });

  it("is false for a typed input", async () => {
    const env = await started(setup());
    env.store.setInput("hej");
    env.store.run();
    await flush();
    env.rephrases[0].reply.resolve({ text: "Hej!", timing: { totalMs: 1 } });
    await flush();
    expect(env.store.getState().assist.result).not.toBeNull();
    expect(env.store.canReplace()).toBe(false);
  });

  it("is false for a handed-off input", async () => {
    const env = await started(
      setup({ stored: { [THREADS_KEY]: [thread("t1", [turn("u1", "done")])] } })
    );
    env.store.handoff("u1");
    env.store.run();
    await flush();
    env.rephrases[0].reply.resolve({ text: "Hej!", timing: { totalMs: 1 } });
    await flush();
    expect(env.store.getState().assist.result).not.toBeNull();
    expect(env.store.canReplace()).toBe(false);
  });

  it("is false once the grabbed input is edited, even back to the same text", async () => {
    const env = await polished();
    const original = env.store.getState().assist.input;
    env.store.setInput(original + "!");
    expect(env.store.canReplace()).toBe(false);
    env.store.setInput(original);
    expect(env.store.canReplace()).toBe(false);
  });

  it("is false when the result came from another grab", async () => {
    const env = await polished();
    const { assist } = env.store.getState();
    // Forge the one mismatch: same input and origin, a result bound elsewhere.
    (assist.result!.request as { grabId: string | null }).grabId = "some-other-grab";
    expect(env.store.canReplace()).toBe(false);
  });

  it("is false when the input differs from the result's request", async () => {
    const env = await polished();
    const { assist } = env.store.getState();
    (assist.result!.request as { input: string }).input = "något annat";
    expect(env.store.canReplace()).toBe(false);
  });
});

describe("replaceDraft", () => {
  async function polished() {
    const env = await started(setup());
    await env.store.grab();
    env.store.run();
    await flush();
    env.rephrases[0].reply.resolve({ text: "Hej! Jag vill ha hjälp.", timing: { totalMs: 1 } });
    await flush();
    return env;
  }

  it("replaces against the grab and moves the grab onto what the composer now holds", async () => {
    const env = await polished();
    const before = env.store.getState().assist.grab!;
    const response = await env.store.replaceDraft();
    expect(response).toEqual({ success: true, text: "Hej! Jag vill ha hjälp." });
    expect(env.replaced).toEqual([{ snapshot: before, payload: "Hej! Jag vill ha hjälp." }]);

    const after = env.store.getState().assist;
    expect(after.grab).toMatchObject({ tabId: 7, contactNo: "123456", text: "Hej! Jag vill ha hjälp." });
    expect(after.grab!.grabId).not.toBe(before.grabId);
    // Nothing else changed, so the result follows the grab: Try again and a
    // second Replace still work against the draft as it now stands.
    expect(after.result!.request.grabId).toBe(after.grab!.grabId);
    expect(env.store.canReplace()).toBe(true);

    env.store.retry();
    await flush();
    env.rephrases[1].reply.resolve({ text: "Hej, jag behöver hjälp.", timing: { totalMs: 1 } });
    await flush();
    await env.store.replaceDraft();
    expect(env.replaced[1].snapshot.text).toBe("Hej! Jag vill ha hjälp.");
  });

  it("does not rebind the result when the input changed during the replace", async () => {
    const env = await polished();
    const pending = env.store.replaceDraft();
    env.store.setInput("ändrat");
    await pending;
    expect(env.store.getState().assist.grab!.text).toBe("Hej! Jag vill ha hjälp.");
    expect(env.store.canReplace()).toBe(false);
  });

  it("is not-eligible without a replaceable result, and sends nothing", async () => {
    const env = await started(setup());
    env.store.setInput("hej");
    expect(await env.store.replaceDraft()).toEqual({ success: false, reason: "not-eligible" });
    expect(env.replaced).toEqual([]);
  });

  it("passes a refusal through and leaves the grab as it was", async () => {
    const env = await polished();
    const grab = env.store.getState().assist.grab;
    env.answerReplace({ success: false, reason: "changed" });
    expect(await env.store.replaceDraft()).toEqual({ success: false, reason: "changed" });
    expect(env.store.getState().assist.grab).toBe(grab);
  });

  it("turns a bridge rejection into its reason", async () => {
    const env = await polished();
    env.answerReplace(new ComposerError("no-response"));
    expect(await env.store.replaceDraft()).toEqual({ success: false, reason: "no-response" });
  });
});

describe("copy and insert", () => {
  it("copy writes the result to the clipboard; insert goes through the bridge", async () => {
    const env = await started(setup());
    expect(await env.store.copyResult()).toBe(false);
    env.store.setInput("hej");
    env.store.run();
    await flush();
    env.rephrases[0].reply.resolve({ text: "Hej!", timing: { totalMs: 1 } });
    await flush();
    expect(await env.store.copyResult()).toBe(true);
    expect(env.clipboard).toEqual(["Hej!"]);
    expect(await env.store.insertResult()).toBe(true);
    expect(env.inserted).toEqual(["Hej!"]);
  });
});

describe("assist draft", () => {
  it("is written without the grab, and read back as typed text", async () => {
    const env = await started(setup());
    await env.store.grab();
    env.store.setTarget("en");
    env.store.setInstruction("kort");
    env.store.run("formal");
    await flush();
    env.rephrases[0].reply.resolve({ text: "Hej.", timing: { totalMs: 1 } });
    await flush();

    const stored = env.storage.data[DRAFT_KEY] as Record<string, unknown>;
    expect(stored).not.toHaveProperty("grab");
    expect(JSON.stringify(stored)).not.toContain('"tabId"');
    expect(stored).toMatchObject({
      input: "hej jag vill ha hjälp",
      target: "en",
      targetPinned: true,
      style: "formal",
      instruction: "kort",
      result: { text: "Hej." },
    });

    const next = await started(setup({ stored: { [DRAFT_KEY]: stored } }));
    expect(next.store.getState().assist).toMatchObject({
      input: "hej jag vill ha hjälp",
      inputOrigin: "typed",
      grab: null,
      target: "en",
      targetPinned: true,
      style: "formal",
      instruction: "kort",
      status: "idle",
      result: { text: "Hej." },
    });
    expect(next.store.canReplace()).toBe(false);
  });

  it("keeps Try again working for a restored result that came from a grab", async () => {
    const env = await started(setup());
    await env.store.grab();
    env.store.setTarget("en");
    env.store.run("shorter");
    await flush();
    env.rephrases[0].reply.resolve({ text: "Hi, help me.", timing: { totalMs: 1 } });
    await flush();

    const next = await started(setup({ stored: { [DRAFT_KEY]: env.storage.data[DRAFT_KEY] } }));
    expect(next.store.getState().assist.result!.request.grabId).toBeNull();
    next.store.retry();
    await flush();
    expect(next.rephrases).toHaveLength(1);
    expect(next.rephrases[0]).toMatchObject({
      text: "hej jag vill ha hjälp",
      target: "en",
      style: "shorter",
    });
    next.rephrases[0].reply.resolve({ text: "Hi, please help.", timing: { totalMs: 1 } });
    await flush();
    expect(next.store.getState().assist.result).toMatchObject({ text: "Hi, please help." });
    expect(next.store.canReplace()).toBe(false);
  });
});

describe("useAssistStore", () => {
  it("re-renders on a change", async () => {
    const env = setup({ config: null });
    const host = document.createElement("div");
    const root = createRoot(host);
    const View = () => createElement("span", null, useAssistStore(env.store).assist.input);
    await act(async () => root.render(createElement(View)));
    await act(async () => env.store.setInput("hej"));
    expect(host.textContent).toBe("hej");
    act(() => root.unmount());
  });
});

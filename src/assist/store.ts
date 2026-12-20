// The Assistant module's state: the sj-rag connection, the RAG threads and the
// assist tab, in one module-scope store.
//
// It lives outside React on purpose. ModuleWrapper unmounts a module on
// collapse and on fullscreen, and an answer that is on its way must still land
// - so the requests, their abort controllers and the storage writes all belong
// here, and the component only renders what the store holds.
//
// Two things are kept in chrome.storage.local: the threads and the assist
// draft, each under its own key and nothing else. Writes go one at a time and
// always carry the state as it is when they start, so a burst of changes
// coalesces into the latest one and an earlier write can never land after a
// later one. The very first write of a question is never skipped: a panel
// that closes mid-answer comes back with the question, marked stopped.
//
// Replacing the agent's draft in CXone is the one thing here that writes into
// another page, and it is guarded twice. The store only offers it for a result
// made from exactly the draft that was grabbed, and the content script refuses
// it if the draft changed since.
import { useSyncExternalStore } from "react";
import type {
  AskRequest,
  AssistConfig,
  AssistErrorInfo,
  AssistRequestSnapshot,
  AssistResultState,
  AssistStore,
  AssistStoreState,
  AssistTabState,
  ComposerBridge,
  ComposerErrorReason,
  Grab,
  HistoryTurn,
  InputOrigin,
  RagEvent,
  ReplaceChatTextResponse,
  RephraseStyle,
  SjRagClient,
  TargetLang,
  Thread,
  Turn,
} from "./types";
import { ASSIST_DRAFT_KEY, RAG_THREADS_KEY } from "./types";
import { AssistError, createSjRagClient } from "./sjRagClient";
import {
  getAssistConfig,
  hasHostPermission,
  subscribeAssistConfig,
  subscribePermissions,
} from "../sync/assistConfig";
import { ComposerError, cxoneTab } from "../sync/cxoneTab";
import { guessLineLang } from "../utils/lineLang";

// --- budget ----------------------------------------------------------------

export const MAX_THREADS = 30;
export const MAX_TURNS_PER_THREAD = 20;
export const MAX_QUESTION_CHARS = 2000;
/** The serialized threads, in UTF-8 bytes. Well inside storage.local's quota. */
export const MAX_THREADS_BYTES = 1024 * 1024;
/** How many done turns a follow-up sends back as history. */
export const FOLLOW_UP_TURNS = 4;

// --- dependencies ----------------------------------------------------------

/** The part of chrome.storage.local the store uses. */
export interface StorageLike {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

/**
 * Everything the store reaches outside itself. The real ones are the defaults;
 * tests hand in fakes, so no test touches chrome, the network or CXone.
 */
export interface AssistStoreDeps {
  getConfig: () => Promise<AssistConfig | null>;
  subscribeConfig: (listener: (config: AssistConfig | null) => void) => () => void;
  hasPermission: (baseUrl: string) => Promise<boolean>;
  subscribePermissions: (listener: () => void) => () => void;
  createClient: (config: AssistConfig) => SjRagClient;
  bridge: ComposerBridge;
  /** Null where there is no extension storage (a dev tab): nothing persists. */
  storage: () => StorageLike | null;
  writeClipboard: (text: string) => Promise<void>;
  newId: () => string;
  now: () => number;
}

function localArea(): StorageLike | null {
  if (typeof chrome === "undefined") return null;
  return (chrome?.storage?.local as StorageLike | undefined) ?? null;
}

let idCounter = 0;
function randomId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  idCounter += 1;
  return `${Date.now().toString(36)}-${idCounter}`;
}

const defaultDeps: AssistStoreDeps = {
  getConfig: getAssistConfig,
  subscribeConfig: subscribeAssistConfig,
  hasPermission: hasHostPermission,
  subscribePermissions,
  createClient: createSjRagClient,
  bridge: cxoneTab,
  storage: localArea,
  writeClipboard: (text) => navigator.clipboard.writeText(text),
  newId: randomId,
  now: () => Date.now(),
};

// --- pure helpers ----------------------------------------------------------

const UNCONFIGURED: AssistErrorInfo = {
  kind: "unconfigured",
  message: "Set up the assistant in Settings → Assistant.",
};
const NO_PERMISSION: AssistErrorInfo = {
  kind: "no-permission",
  message: "Chrome has not granted access to sj-rag yet.",
};

/** Any rejection as something the panel can show. */
function errorInfo(error: unknown): AssistErrorInfo {
  if (error instanceof AssistError) return error.info;
  return { kind: "server", message: "Unexpected error talking to sj-rag." };
}

/** The line language as a rephrase target; undefined when the text will not say. */
function targetOf(text: string): TargetLang | undefined {
  const lang = guessLineLang(text);
  if (lang === "se") return "sv";
  if (lang === "en") return "en";
  return undefined;
}

/**
 * The target the switch shows: the agent's choice once they flipped it,
 * otherwise whatever the text reads as, and the previous target when the text
 * does not say. Never the chat's queue language - the text being sent is what
 * decides.
 */
function followTarget(assist: AssistTabState, input: string): TargetLang {
  if (assist.targetPinned) return assist.target;
  return targetOf(input) ?? assist.target;
}

const bytes = (value: unknown): number =>
  new TextEncoder().encode(JSON.stringify(value)).length;

const hasPending = (thread: Thread) => thread.turns.some((t) => t.status === "pending");

/**
 * The threads cut down to the budget. Turns past the per-thread cap go oldest
 * first; then whole threads go, oldest first, until both the count and the
 * size fit. A thread still waiting on an answer is the last to go, and the one
 * thread left is trimmed by turns rather than dropped. Returns the ids of the
 * turns that were cut, so their requests can be aborted.
 */
export function applyBudget(threads: Thread[]): { threads: Thread[]; dropped: string[] } {
  const dropped: string[] = [];
  let kept = threads.map((thread) => {
    if (thread.turns.length <= MAX_TURNS_PER_THREAD) return thread;
    const cut = thread.turns.length - MAX_TURNS_PER_THREAD;
    thread.turns.slice(0, cut).forEach((t) => dropped.push(t.id));
    return { ...thread, turns: thread.turns.slice(cut) };
  });

  const evictOne = () => {
    const idle = kept.findIndex((t) => !hasPending(t));
    const index = idle === -1 ? 0 : idle;
    kept[index].turns.forEach((t) => dropped.push(t.id));
    kept = kept.filter((_, i) => i !== index);
  };

  while (kept.length > MAX_THREADS) evictOne();
  while (kept.length > 1 && bytes(kept) > MAX_THREADS_BYTES) evictOne();
  while (kept.length === 1 && kept[0].turns.length > 1 && bytes(kept) > MAX_THREADS_BYTES) {
    const [only] = kept;
    dropped.push(only.turns[0].id);
    kept = [{ ...only, turns: only.turns.slice(1) }];
  }
  return { threads: kept, dropped };
}

/** A thread's last done turns as /ask takes them. The raw answer goes back, only here. */
export function followUpHistory(thread: Thread): HistoryTurn[] {
  return thread.turns
    .filter((t) => t.status === "done" && t.result)
    .slice(-FOLLOW_UP_TURNS)
    .map((t) => ({ question: t.question, answer: t.result!.answer }));
}

/**
 * Stored threads read back. Storage can hold anything an older build or a
 * half-finished write left there, so whatever does not look like a thread is
 * dropped rather than trusted, and a turn that was waiting when the panel
 * closed is stopped: nothing is coming for it any more.
 */
function hydrateThreads(value: unknown): Thread[] {
  if (!Array.isArray(value)) return [];
  const threads: Thread[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const thread = raw as Partial<Thread>;
    if (typeof thread.id !== "string" || !Array.isArray(thread.turns)) continue;
    const turns = thread.turns
      .filter(
        (t): t is Turn =>
          !!t && typeof t === "object" && typeof t.id === "string" && typeof t.question === "string"
      )
      .map((t): Turn => {
        if (t.status !== "pending") return t;
        const { progress: _progress, ...rest } = t;
        return { ...rest, status: "stopped" };
      });
    if (turns.length === 0) continue;
    threads.push({
      id: thread.id,
      createdAt: typeof thread.createdAt === "number" ? thread.createdAt : 0,
      turns,
    });
  }
  return threads;
}

/** What goes under ASSIST_DRAFT_KEY: the tab minus the grab and the run state. */
interface StoredDraft {
  input: string;
  inputOrigin: InputOrigin;
  target: TargetLang;
  targetPinned: boolean;
  style: RephraseStyle;
  instruction: string;
  result: AssistResultState | null;
}

const STYLES: readonly RephraseStyle[] = ["polish", "shorter", "friendlier", "formal"];

const isTarget = (v: unknown): v is TargetLang => v === "sv" || v === "en";

/**
 * A stored draft read back into the tab. The grab is never stored - its tab id
 * means nothing in another session - so a draft that came from one comes back
 * as typed text, and its result can no longer replace anything. The result is
 * rebound to that typed text, so Try again still repeats it instead of
 * waiting on a grab that is gone.
 */
function hydrateDraft(value: unknown, fallback: AssistTabState): AssistTabState {
  if (!value || typeof value !== "object") return fallback;
  const draft = value as Partial<StoredDraft>;
  const result =
    draft.result &&
    typeof draft.result.text === "string" &&
    draft.result.request &&
    typeof draft.result.request.input === "string"
      ? { ...draft.result, request: { ...draft.result.request, grabId: null } }
      : null;
  return {
    ...fallback,
    input: typeof draft.input === "string" ? draft.input : "",
    inputOrigin: draft.inputOrigin === "rag" ? "rag" : "typed",
    target: isTarget(draft.target) ? draft.target : fallback.target,
    targetPinned: draft.targetPinned === true,
    style: STYLES.includes(draft.style as RephraseStyle) ? (draft.style as RephraseStyle) : "polish",
    instruction: typeof draft.instruction === "string" ? draft.instruction : "",
    result,
  };
}

function initialAssist(): AssistTabState {
  return {
    input: "",
    inputOrigin: "typed",
    grab: null,
    target: "sv",
    targetPinned: false,
    style: "polish",
    instruction: "",
    status: "idle",
    result: null,
    error: null,
  };
}

function initialState(): AssistStoreState {
  return {
    tab: "rag",
    // Unknown until the first check has read the config: showing the setup
    // card for the moment that takes would only flash.
    server: { status: "unknown" },
    threads: [],
    assist: initialAssist(),
    persistError: null,
  };
}

// --- the store -------------------------------------------------------------

export function createAssistStore(overrides: Partial<AssistStoreDeps> = {}): AssistStore {
  const deps: AssistStoreDeps = { ...defaultDeps, ...overrides };

  let state = initialState();
  const listeners = new Set<() => void>();

  const set = (next: Partial<AssistStoreState>) => {
    state = { ...state, ...next };
    listeners.forEach((l) => l());
  };
  const setAssist = (next: Partial<AssistTabState>) => set({ assist: { ...state.assist, ...next } });

  // --- persistence ---------------------------------------------------------

  /** Resolves once the stored threads and draft are read; writes wait for it. */
  let hydrated: Promise<void> | null = null;

  /**
   * One writer per key. A write reads the state when it starts, so while one
   * is in flight, any number of further changes become the single next write.
   */
  function writer(key: string, value: () => unknown) {
    let running = false;
    let again = false;

    const write = async () => {
      running = true;
      try {
        await hydrated;
        do {
          again = false;
          const area = deps.storage();
          if (!area) continue;
          try {
            await area.set({ [key]: value() });
            if (state.persistError) set({ persistError: null });
          } catch (error) {
            console.warn("SJ Wizard: could not save the assistant state.", error);
            set({ persistError: "Couldn't save to Chrome storage. It's kept until the panel closes." });
          }
        } while (again);
      } finally {
        running = false;
      }
    };

    return () => {
      if (running) {
        again = true;
        return;
      }
      void write();
    };
  }

  const persistThreads = writer(RAG_THREADS_KEY, () => state.threads);
  const persistDraft = writer(ASSIST_DRAFT_KEY, (): StoredDraft => {
    const { input, inputOrigin, target, targetPinned, style, instruction, result } = state.assist;
    return { input, inputOrigin, target, targetPinned, style, instruction, result };
  });

  /** Bumped by clearThreads; a callback from before it finds nothing to update. */
  let threadEpoch = 0;
  /** Set once the agent touched the assist tab, so a late hydrate cannot undo it. */
  let assistTouched = false;

  async function hydrate() {
    const area = deps.storage();
    if (!area) return;
    const epoch = threadEpoch;
    let stored: Record<string, unknown> = {};
    try {
      const [threads, draft] = await Promise.all([
        area.get(RAG_THREADS_KEY),
        area.get(ASSIST_DRAFT_KEY),
      ]);
      stored = { ...threads, ...draft };
    } catch (error) {
      console.warn("SJ Wizard: could not read the assistant state.", error);
      return;
    }

    // A question asked before the read came back is kept after the stored
    // ones; a clear in the meantime means the stored ones stay gone.
    if (epoch === threadEpoch) {
      setThreads([...hydrateThreads(stored[RAG_THREADS_KEY]), ...state.threads]);
    }
    if (!assistTouched) {
      const assist = hydrateDraft(stored[ASSIST_DRAFT_KEY], state.assist);
      set({ assist: { ...assist, target: followTarget(assist, assist.input) } });
    }
  }

  // --- server --------------------------------------------------------------

  let started = false;
  let client: SjRagClient | null = null;
  let clientConfig: AssistConfig | null = null;
  /** The check in flight, which an ask waits for before picking a client. */
  let checking: Promise<void> | null = null;
  let checkSeq = 0;

  function start() {
    if (started) return;
    started = true;
    hydrated = hydrate();
    deps.subscribeConfig(() => void checkServer());
    deps.subscribePermissions(() => void checkServer());
  }

  function checkServer(): Promise<void> {
    const seq = ++checkSeq;
    const current = () => seq === checkSeq;

    const run = async () => {
      const config = await deps.getConfig();
      if (!current()) return;
      if (!config) {
        client = null;
        clientConfig = null;
        set({ server: { status: "unconfigured" } });
        return;
      }
      const permitted = await deps.hasPermission(config.baseUrl);
      if (!current()) return;
      if (!permitted) {
        client = null;
        clientConfig = null;
        set({ server: { status: "no-permission" } });
        return;
      }

      if (
        !client ||
        clientConfig?.baseUrl !== config.baseUrl ||
        clientConfig?.apiKey !== config.apiKey
      ) {
        client = deps.createClient(config);
        clientConfig = config;
      }
      set({ server: { status: "unknown" } });
      try {
        const health = await client.health();
        if (!current()) return;
        set({
          server: health.ok
            ? { status: "up" }
            : { status: "down", detail: "sj-rag says it is not ready." },
        });
      } catch (error) {
        if (!current()) return;
        const info = errorInfo(error);
        set({
          server:
            info.kind === "outdated-server"
              ? { status: "outdated", detail: info.message }
              : { status: "down", detail: info.message },
        });
      }
    };

    const promise = run().finally(() => {
      if (checking === promise) checking = null;
    });
    checking = promise;
    return promise;
  }

  /**
   * The client to send with, once any check under way has settled. Rejects
   * with the reason there is none, which is exactly what the turn or the
   * assist tab then shows.
   */
  async function readyClient(): Promise<SjRagClient> {
    if (!started) start();
    if (!checking && !client && state.server.status === "unknown") void checkServer();
    if (checking) await checking;
    if (client) return client;
    throw new AssistError(state.server.status === "no-permission" ? NO_PERMISSION : UNCONFIGURED);
  }

  /** What a request's outcome says about the server, for the status dot. */
  function noteOutcome(error: AssistErrorInfo | null) {
    const { status } = state.server;
    if (!error) {
      if (status === "down" || status === "unknown") set({ server: { status: "up" } });
    } else if (error.kind === "unreachable") {
      set({ server: { status: "down", detail: error.message } });
    } else if (error.kind === "outdated-server") {
      set({ server: { status: "outdated", detail: error.message } });
    }
  }

  // --- threads -------------------------------------------------------------

  /** The abort controller of every turn still waiting on its answer. */
  const inFlight = new Map<string, AbortController>();

  const findTurn = (turnId: string): { thread: Thread; turn: Turn } | null => {
    for (const thread of state.threads) {
      const turn = thread.turns.find((t) => t.id === turnId);
      if (turn) return { thread, turn };
    }
    return null;
  };

  const updateTurn = (turnId: string, update: (turn: Turn) => Turn) => {
    set({
      threads: state.threads.map((thread) =>
        thread.turns.some((t) => t.id === turnId)
          ? { ...thread, turns: thread.turns.map((t) => (t.id === turnId ? update(t) : t)) }
          : thread
      ),
    });
  };

  /** Sets the threads, cut to the budget, aborting anything that was cut. */
  const setThreads = (threads: Thread[]) => {
    const budgeted = applyBudget(threads);
    budgeted.dropped.forEach((id) => {
      inFlight.get(id)?.abort();
      inFlight.delete(id);
    });
    set({ threads: budgeted.threads });
  };

  const newTurn = (question: string): Turn => ({
    id: deps.newId(),
    question: question.slice(0, MAX_QUESTION_CHARS),
    status: "pending",
    progress: "Söker…",
    askedAt: deps.now(),
  });

  /**
   * Sends one turn and lands its outcome. The turn is already in the threads
   * and already being written, so a panel closed from here on still has it.
   */
  function send(turnId: string, question: string, history: HistoryTurn[]) {
    const controller = new AbortController();
    inFlight.set(turnId, controller);
    const epoch = threadEpoch;

    /** Only a turn still waiting, from before no clear, takes an update. */
    const stillWaiting = () =>
      epoch === threadEpoch && findTurn(turnId)?.turn.status === "pending";

    const onEvent = (event: RagEvent) => {
      if (!stillWaiting()) return;
      let progress: string | null = null;
      if (event.type === "status") progress = event.text;
      else if (event.type === "search") progress = `Söker: ${event.query}`;
      if (progress !== null) {
        const line = progress;
        // Not written: progress is only worth anything while the panel is open.
        updateTurn(turnId, (t) => ({ ...t, progress: line }));
      }
    };

    const request: AskRequest = { question, history, signal: controller.signal, onEvent };

    void (async () => {
      try {
        const answer = await (await readyClient()).ask(request);
        noteOutcome(null);
        if (!stillWaiting()) return;
        updateTurn(turnId, ({ progress: _p, error: _e, ...t }) => ({
          ...t,
          status: "done",
          result: answer,
        }));
      } catch (error) {
        const info = errorInfo(error);
        noteOutcome(info);
        if (!stillWaiting()) return;
        updateTurn(turnId, ({ progress: _p, ...t }) =>
          info.kind === "aborted" ? { ...t, status: "stopped" } : { ...t, status: "error", error: info }
        );
      } finally {
        if (inFlight.get(turnId) === controller) inFlight.delete(turnId);
      }
      // The answer is what the size budget is about, so it is applied again
      // now that one has landed.
      setThreads(state.threads);
      persistThreads();
    })();
  }

  // --- assist --------------------------------------------------------------

  /** The rephrase in flight, if any; one at a time. */
  let running: { controller: AbortController; seq: number } | null = null;
  let runSeq = 0;
  /** Bumped by clearAssist; a run from before it is never current. */
  let assistEpoch = 0;
  /** What the last run sent, for Try again after an error. */
  let lastRequest: AssistRequestSnapshot | null = null;
  let grabSeq = 0;

  const touchAssist = (next: Partial<AssistTabState>) => {
    assistTouched = true;
    setAssist(next);
    persistDraft();
  };

  /** The grab a run from the current input would be bound to. */
  const currentGrabId = (): string | null =>
    state.assist.inputOrigin === "grabbed" ? (state.assist.grab?.grabId ?? null) : null;

  /** Whether the snapshot was taken from the input and grab the tab shows now. */
  const matchesTab = (snapshot: AssistRequestSnapshot) =>
    state.assist.input === snapshot.input && currentGrabId() === snapshot.grabId;

  /** Whether a result for this snapshot still belongs to what the tab shows. */
  const isCurrent = (snapshot: AssistRequestSnapshot, epoch: number) =>
    epoch === assistEpoch && matchesTab(snapshot);

  const abortRun = () => {
    running?.controller.abort();
    running = null;
  };

  /** A new input from outside the text box: the target follows it again. */
  const replaceInput = (
    input: string,
    inputOrigin: InputOrigin,
    grab: Grab | null,
    instruction = state.assist.instruction
  ) => {
    abortRun();
    const unpinned = { ...state.assist, targetPinned: false };
    touchAssist({
      input,
      inputOrigin,
      grab,
      instruction,
      targetPinned: false,
      target: followTarget(unpinned, input),
      status: "idle",
      result: null,
      error: null,
    });
  };

  function rephrase(snapshot: AssistRequestSnapshot) {
    abortRun();
    const seq = ++runSeq;
    const controller = new AbortController();
    running = { controller, seq };
    const epoch = assistEpoch;
    lastRequest = snapshot;
    touchAssist({ status: "running", error: null, style: snapshot.style });

    void (async () => {
      try {
        const result = await (await readyClient()).rephrase({
          text: snapshot.input,
          target: snapshot.target,
          style: snapshot.style,
          instruction: snapshot.instruction.trim() || undefined,
          signal: controller.signal,
        });
        noteOutcome(null);
        if (running?.seq !== seq) return;
        running = null;
        // A result for text that is no longer in the box is dropped: it could
        // be copied or replaced as if it were the polish of what is there now.
        touchAssist(
          isCurrent(snapshot, epoch)
            ? { status: "idle", result: { text: result.text, request: snapshot } }
            : { status: "idle" }
        );
      } catch (error) {
        const info = errorInfo(error);
        noteOutcome(info);
        if (running?.seq !== seq) return;
        running = null;
        touchAssist(
          info.kind === "aborted" || !isCurrent(snapshot, epoch)
            ? { status: "idle" }
            : { status: "error", error: info }
        );
      }
    })();
  }

  // --- the interface -------------------------------------------------------

  const store: AssistStore = {
    getState: () => state,

    subscribe(listener) {
      const first = listeners.size === 0;
      listeners.add(listener);
      if (!started) start();
      // Each time the module comes back into view the server is asked again;
      // it may have come up (or gone down) while it was collapsed.
      if (first) void checkServer();
      return () => {
        listeners.delete(listener);
      };
    },

    setTab(tab) {
      if (state.tab !== tab) set({ tab });
    },

    checkServer: () => {
      if (!started) start();
      return checkServer();
    },

    ask(question) {
      const text = question.trim();
      if (!text) return;
      if (!started) start();
      const turn = newTurn(text);
      const thread: Thread = { id: deps.newId(), createdAt: deps.now(), turns: [turn] };
      setThreads([...state.threads, thread]);
      persistThreads();
      send(turn.id, turn.question, []);
    },

    followUp(threadId, question) {
      const text = question.trim();
      const thread = state.threads.find((t) => t.id === threadId);
      if (!text || !thread || hasPending(thread)) return;
      const history = followUpHistory(thread);
      const turn = newTurn(text);
      setThreads(
        state.threads.map((t) => (t.id === threadId ? { ...t, turns: [...t.turns, turn] } : t))
      );
      persistThreads();
      send(turn.id, turn.question, history);
    },

    stop(turnId) {
      const found = findTurn(turnId);
      if (found?.turn.status !== "pending") return;
      inFlight.get(turnId)?.abort();
      inFlight.delete(turnId);
      updateTurn(turnId, ({ progress: _p, ...t }) => ({ ...t, status: "stopped" }));
      persistThreads();
    },

    rate(turnId, rating) {
      const found = findTurn(turnId);
      const result = found?.turn.result;
      if (!found || found.turn.status !== "done" || !result) return;
      // Clicking the rating a turn already has takes it back.
      const next: -1 | 0 | 1 = rating !== 0 && found.turn.rating === rating ? 0 : rating;
      updateTurn(turnId, (t) => ({ ...t, rating: next }));
      persistThreads();
      void readyClient()
        .then((c) => c.feedback(result.id, next))
        .catch((error) => console.warn("SJ Wizard: could not send the rating to sj-rag.", error));
    },

    clearThreads() {
      threadEpoch += 1;
      inFlight.forEach((controller) => controller.abort());
      inFlight.clear();
      set({ threads: [] });
      // Queued behind any write still running, and reading the state when it
      // starts: the last thing written is the empty list.
      persistThreads();
    },

    handoff(turnId) {
      // answerBody only. The full answer carries the sources block and the
      // internal note, and neither may reach a customer - so with no body,
      // there is nothing to hand over.
      const body = findTurn(turnId)?.turn.result?.answerBody;
      if (typeof body !== "string" || !body.trim()) return;
      replaceInput(body, "rag", null);
      set({ tab: "assist" });
    },

    setInput(text) {
      if (text === state.assist.input) return;
      // Typed text is the agent's own, so a result can no longer claim to be
      // the polish of the grabbed draft.
      touchAssist({
        input: text,
        inputOrigin: "typed",
        target: followTarget(state.assist, text),
      });
    },

    async grab() {
      const seq = ++grabSeq;
      const epoch = assistEpoch;
      // Rejects with the bridge's ComposerError; the tab shows its reason.
      const snapshot = await deps.bridge.read();
      if (seq !== grabSeq || epoch !== assistEpoch) return;
      replaceInput(snapshot.text, "grabbed", { ...snapshot, grabId: deps.newId() });
    },

    setTarget(target) {
      touchAssist({ target, targetPinned: true });
    },

    setInstruction(text) {
      if (text !== state.assist.instruction) touchAssist({ instruction: text });
    },

    run(style) {
      const { input, target, instruction } = state.assist;
      if (!input.trim()) return;
      rephrase({
        input,
        target,
        style: style ?? "polish",
        instruction,
        grabId: currentGrabId(),
      });
    },

    retry() {
      // After an error, Try again means the run that failed - which may be a
      // chip on the same text as the result still on screen, not the result's
      // own request.
      const { status, result } = state.assist;
      const request = status === "error" ? lastRequest : (result?.request ?? lastRequest);
      // A request for text that has since been edited or re-grabbed would be
      // dropped on arrival anyway, so it is not sent: no GPU time for an
      // answer nobody can see.
      if (request && matchesTab(request)) rephrase({ ...request });
    },

    clearAssist() {
      assistEpoch += 1;
      grabSeq += 1;
      lastRequest = null;
      replaceInput("", "typed", null, "");
    },

    canReplace() {
      const { result, grab, input, inputOrigin } = state.assist;
      return (
        !!result &&
        !!grab &&
        inputOrigin === "grabbed" &&
        result.request.grabId === grab.grabId &&
        input === result.request.input
      );
    },

    async copyResult() {
      const result = state.assist.result;
      if (!result) return false;
      try {
        await deps.writeClipboard(result.text);
        return true;
      } catch {
        return false;
      }
    },

    async insertResult() {
      const result = state.assist.result;
      if (!result) return false;
      try {
        return await deps.bridge.insert(result.text);
      } catch {
        return false;
      }
    },

    async replaceDraft() {
      if (!store.canReplace()) return { success: false, reason: "not-eligible" } as const;
      const { grab, result } = state.assist as AssistTabState & {
        grab: Grab;
        result: AssistResultState;
      };

      let response: ReplaceChatTextResponse;
      try {
        response = await deps.bridge.replace(grab, result.text);
      } catch (error) {
        const reason: ComposerErrorReason =
          error instanceof ComposerError ? error.reason : "no-response";
        return { success: false, reason } as const;
      }
      if (!response.success) return response;

      // The composer now holds the result, so that is what the grab is: a new
      // read, with a new id. The result moves onto it only if the tab is still
      // exactly as it was when Replace was clicked - then Try again and a
      // second Replace work against the draft as it now stands.
      const unchanged =
        state.assist.grab === grab && state.assist.result === result && store.canReplace();
      const nextGrab: Grab = { ...grab, text: response.text, grabId: deps.newId() };
      if (!unchanged) {
        if (state.assist.grab === grab) touchAssist({ grab: nextGrab });
        return response;
      }
      const request = { ...result.request, grabId: nextGrab.grabId };
      touchAssist({ grab: nextGrab, result: { ...result, request } });
      return response;
    },
  };

  return store;
}

/** The panel's one store. Nothing is read or requested until something subscribes. */
export const assistStore: AssistStore = createAssistStore();

/**
 * The store's state, re-rendering on every change. Takes another store for
 * component tests; the module passes nothing.
 */
export function useAssistStore(store: AssistStore = assistStore): AssistStoreState {
  return useSyncExternalStore(store.subscribe, store.getState, store.getState);
}

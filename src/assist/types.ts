// The contract the Assistant module is built against: the user's sj-rag
// server, the panel's store, and the two messages that read and replace the
// CXone composer. Several parts are written in parallel against this file, so
// it holds only types and the few constants every side has to agree on - no
// behavior.
//
// The content script imports from here with `import type` only. Anything else
// would pull panel code into a classic content-script bundle.

// --- configuration ---------------------------------------------------------

/**
 * Where the user's sj-rag server is and how to talk to it. Per machine, in
 * chrome.storage.local under ASSIST_CONFIG_KEY - never in Firestore, the build
 * or the manifest.
 */
export interface AssistConfig {
  /** An origin with no trailing slash: https://host or http://127.0.0.1:port. */
  baseUrl: string;
  /** Sent as the x-api-key header on every call. */
  apiKey: string;
}

export const ASSIST_CONFIG_KEY = "sjw:assistConfig";
export const RAG_THREADS_KEY = "sjw:ragThreads";
export const ASSIST_DRAFT_KEY = "sjw:assistDraft";

// --- server ----------------------------------------------------------------

/**
 * What GET /health answers. `features` is how the panel tells a server that
 * has not been restarted onto the new code from one that has: without both
 * REQUIRED_FEATURES the module shows "server needs an update" rather than
 * offering answers it cannot copy safely.
 */
export interface ServerCapabilities {
  ok: boolean;
  features: string[];
}

export const REQUIRED_FEATURES: readonly string[] = ["rephrase", "answerBody"];

export interface RagSource {
  url: string;
  title: string;
  section?: string;
  /** On the staff-only KB host: fine to read, never to send to a customer. */
  internal: boolean;
}

/** The server's done event, and the non-stream /ask body, once complete. */
export interface RagAnswer {
  /** Server id, for POST /feedback. */
  id: string;
  /** The full answer, sources block included. Only ever sent back as history. */
  answer: string;
  /** The answer without its sources block and internal note: what is shown,
   *  copied and handed to the assist tab. */
  answerBody: string;
  /** The "Så hanterar vi det vanligtvis ..." line, shown apart; null if none. */
  internalNote: string | null;
  sources: RagSource[];
  noSource: boolean;
  timing: { totalMs: number };
}

export type RagEvent =
  | { type: "status"; text: string }
  | { type: "search"; query: string; pages: { title: string; url: string }[] }
  | { type: "token"; text: string }
  | ({ type: "done" } & RagAnswer)
  | { type: "error"; text: string };

/** One earlier turn of a thread, as /ask takes it. */
export interface HistoryTurn {
  question: string;
  answer: string;
}

export interface AskRequest {
  question: string;
  /** The thread's last 4 done turns, oldest first; [] for a new question. */
  history: HistoryTurn[];
  signal?: AbortSignal;
  /** Every event as it arrives, done included. */
  onEvent?: (event: RagEvent) => void;
}

/** The rephrase target. Swedish is "sv" on the wire. */
export type TargetLang = "sv" | "en";

export type RephraseStyle = "polish" | "shorter" | "friendlier" | "formal";

export interface RephraseRequest {
  text: string;
  target: TargetLang;
  style?: RephraseStyle;
  instruction?: string;
  signal?: AbortSignal;
}

export interface RephraseResult {
  text: string;
  timing: { totalMs: number };
}

export type AssistErrorKind =
  /** No config saved. */
  | "unconfigured"
  /** Config saved, but Chrome has not granted the host. */
  | "no-permission"
  /** 401 - wrong or missing key. */
  | "unauthorized"
  /** The server answered but lacks REQUIRED_FEATURES, or 404 on a new route. */
  | "outdated-server"
  /** Network failure: the home PC is off, Funnel is down. */
  | "unreachable"
  | "timeout"
  /** Any other non-2xx; `message` carries the server's {error}. */
  | "server"
  /** The SSE stream broke, or ended without a done event. */
  | "stream"
  /** The caller aborted. Not shown as an error. */
  | "aborted";

export interface AssistErrorInfo {
  kind: AssistErrorKind;
  /** Short, ready to show in the panel. */
  message: string;
  status?: number;
}

/**
 * The client in src/assist/sjRagClient.ts. Every method rejects with an error
 * carrying an AssistErrorInfo (the client exports the class).
 */
export interface SjRagClient {
  health(): Promise<ServerCapabilities>;
  /** An authenticated call that costs no GPU time; resolves when the key works. */
  checkKey(): Promise<void>;
  ask(request: AskRequest): Promise<RagAnswer>;
  feedback(id: string, rating: -1 | 0 | 1): Promise<void>;
  rephrase(request: RephraseRequest): Promise<RephraseResult>;
}

// --- the CXone composer ----------------------------------------------------

export const READ_CHAT_TEXT = "READ_CHAT_TEXT";
export const REPLACE_CHAT_TEXT = "REPLACE_CHAT_TEXT";

export interface ReadChatTextRequest {
  type: typeof READ_CHAT_TEXT;
}

export type ReadChatTextResponse =
  | {
      success: true;
      /** The composer's text in canonical form (see the composer serializer). */
      text: string;
      /** The contact number of the interaction on screen, or null. */
      contactNo: string | null;
    }
  | { success: false; reason: "no-composer" | "ambiguous" };

export interface ReplaceChatTextRequest {
  type: typeof REPLACE_CHAT_TEXT;
  payload: string;
  /** The canonical text the panel read; the replace refuses if it changed. */
  expected: string;
  /** The contact the text was read from; the replace refuses in another one. */
  contactNo: string | null;
}

export type ReplaceChatTextResponse =
  | {
      success: true;
      /** What the composer holds after the replace, read back canonically. */
      text: string;
    }
  | {
      success: false;
      reason:
        | "no-composer"
        | "ambiguous"
        | "changed"
        | "other-conversation"
        | "write-failed";
    };

/** A composer read the panel can later replace against. */
export interface ComposerSnapshot {
  tabId: number;
  contactNo: string | null;
  text: string;
}

export type ComposerErrorReason =
  | "no-tab"
  | "no-response"
  | "no-composer"
  | "ambiguous";

/**
 * The panel side of the composer messages, in src/sync/cxoneTab.ts. `read`
 * rejects with an error carrying a ComposerErrorReason.
 */
export interface ComposerBridge {
  read(): Promise<ComposerSnapshot>;
  /** Sent to snapshot.tabId only, never re-resolved. */
  replace(snapshot: ComposerSnapshot, payload: string): Promise<ReplaceChatTextResponse>;
  /** The existing INSERT_CHAT_TEXT path, as a template click uses it. */
  insert(text: string): Promise<boolean>;
}

// --- the panel store -------------------------------------------------------

export type TurnStatus = "pending" | "done" | "error" | "stopped";

export interface Turn {
  /** Client id, stable from the moment the question is asked. */
  id: string;
  question: string;
  status: TurnStatus;
  /** The latest status/search line while pending. */
  progress?: string;
  /** Set once done. */
  result?: RagAnswer;
  rating?: -1 | 0 | 1;
  error?: AssistErrorInfo;
  askedAt: number;
}

export interface Thread {
  id: string;
  createdAt: number;
  turns: Turn[];
}

export type InputOrigin = "typed" | "grabbed" | "rag";

/** A composer read, tagged so a result can prove which read it came from. */
export interface Grab extends ComposerSnapshot {
  grabId: string;
}

export interface AssistRequestSnapshot {
  input: string;
  target: TargetLang;
  style: RephraseStyle;
  instruction: string;
  /** The grab the input came from, or null when it was typed or handed off. */
  grabId: string | null;
}

export interface AssistResultState {
  text: string;
  /** Exactly what produced `text`; Try again repeats it. */
  request: AssistRequestSnapshot;
}

export interface AssistTabState {
  input: string;
  inputOrigin: InputOrigin;
  grab: Grab | null;
  target: TargetLang;
  /** True once the agent flipped the switch; the target stops following the text. */
  targetPinned: boolean;
  style: RephraseStyle;
  instruction: string;
  status: "idle" | "running" | "error";
  result: AssistResultState | null;
  error: AssistErrorInfo | null;
}

export type ServerStatus =
  | "unconfigured"
  | "no-permission"
  | "unknown"
  | "up"
  | "down"
  | "outdated";

export interface AssistStoreState {
  tab: "rag" | "assist";
  server: { status: ServerStatus; detail?: string };
  threads: Thread[];
  assist: AssistTabState;
  /** Set when a chrome.storage write failed; the data stays in memory. */
  persistError: string | null;
}

/**
 * The module-scope store in src/assist/store.ts. It outlives the module's
 * component, which ModuleWrapper unmounts on collapse and fullscreen, so an
 * answer that is on its way still lands.
 */
export interface AssistStore {
  getState(): AssistStoreState;
  subscribe(listener: () => void): () => void;

  setTab(tab: AssistStoreState["tab"]): void;
  /** Re-reads config and permission, then GET /health. */
  checkServer(): Promise<void>;

  ask(question: string): void;
  followUp(threadId: string, question: string): void;
  stop(turnId: string): void;
  rate(turnId: string, rating: -1 | 0 | 1): void;
  clearThreads(): void;
  /** Puts the turn's answerBody into the assist tab (origin "rag") and switches to it. */
  handoff(turnId: string): void;

  setInput(text: string): void;
  grab(): Promise<void>;
  setTarget(target: TargetLang): void;
  setInstruction(text: string): void;
  run(style?: RephraseStyle): void;
  retry(): void;
  clearAssist(): void;
  /** True only while the result came from the current grab and nothing changed since. */
  canReplace(): boolean;
  copyResult(): Promise<boolean>;
  insertResult(): Promise<boolean>;
  replaceDraft(): Promise<ReplaceChatTextResponse | { success: false; reason: "not-eligible" | ComposerErrorReason }>;
}

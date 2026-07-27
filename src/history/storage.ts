// What the history page reads, and the only place it talks to chrome.storage.
//
// Both keys below are RESTATED here rather than imported, and that is the
// point: "sjw:chatHistory" is written by src/content/capture/store.ts and
// "sjw:chatTemplates" by src/sync/autocompleteBridge.ts, both of which are
// bundled into - or alongside - a classic content script. Sharing a constant
// with them would mean a value import across that boundary, and a value import
// is how page code ends up in a content-script chunk. The types come over as
// types, which erase; the strings are copied, and the writers are named so the
// copy can be found the day one of them changes.
//
// The page is also opened as a plain tab during development, where chrome does
// not exist at all. Every path below either resolves to the dev seed or to
// empty shapes; none of them throws.

import type {
  ChatHistoryConversation,
  ChatHistoryStore,
} from "../content/capture/types";
import type { ChatTemplateMirror } from "../content/autocomplete/types";
import { seedHistory, seedMirror } from "./seed";

/** The captured history. Written by src/content/capture/store.ts. */
const HISTORY_KEY = "sjw:chatHistory";

/** The mirrored chat templates. Written by src/sync/autocompleteBridge.ts. */
const TEMPLATES_KEY = "sjw:chatTemplates";

/** Turns the dev seed on when the page is opened outside the extension. */
const SEED_FLAG = "seed";

const noop = () => {};

/**
 * Everything the page renders from, read in one go. `error` is the difference
 * between "storage said there is nothing" and "storage did not answer" - an
 * empty history is the normal state at the start of a shift, and it must not
 * look like a failure.
 */
export interface HistorySnapshot {
  history: ChatHistoryStore;
  mirror: ChatTemplateMirror;
  /** True only when the read itself was rejected. */
  error: boolean;
}

/**
 * The current contents of both keys. Never rejects: a read that fails comes
 * back flagged, so the page can say so instead of rendering an empty history
 * that would read as "nothing was captured".
 */
export async function loadHistorySnapshot(): Promise<HistorySnapshot> {
  const area = localArea();
  if (!area) return devSnapshot();

  try {
    const stored = await area.get([HISTORY_KEY, TEMPLATES_KEY]);
    return snapshotFrom(stored);
  } catch (error) {
    console.warn("SJ Wizard: could not read the captured chat history.", error);
    return { ...emptySnapshot(), error: true };
  }
}

/**
 * Calls back whenever either key changes, so an open page follows a chat that
 * is still happening. The callback carries nothing: the page re-reads, which
 * keeps one parsing path instead of two. Returns the unsubscribe.
 */
export function subscribe(onChange: () => void): () => void {
  const event = changeEvent();
  if (!event) return noop;

  const listener = (
    changes: { [name: string]: chrome.storage.StorageChange },
    areaName: string
  ) => {
    if (areaName !== "local") return;
    // Both keys share the area with the panel's own settings, which change for
    // reasons that have nothing to do with this page.
    if (!(HISTORY_KEY in changes) && !(TEMPLATES_KEY in changes)) return;
    onChange();
  };

  event.addListener(listener);
  return () => event.removeListener(listener);
}

/**
 * Whatever a `get` of both keys handed back, as a snapshot. A payload this
 * build cannot read - half-written, hand-edited, or left by a version that
 * filed things differently - is replaced by its empty shape rather than
 * repaired, which is the same call the writer's own reader makes. The two keys
 * are read independently, so a broken one costs only itself.
 *
 * Exported for its unit tests; `loadHistorySnapshot` is its only caller.
 */
export function snapshotFrom(stored: unknown): HistorySnapshot {
  return {
    history: asHistory(valueAt(stored, HISTORY_KEY)),
    mirror: asMirror(valueAt(stored, TEMPLATES_KEY)),
    error: false,
  };
}

/** The value under `key` in whatever shape the area handed back. */
function valueAt(stored: unknown, key: string): unknown {
  if (!stored || typeof stored !== "object") return undefined;
  return (stored as { [name: string]: unknown })[key];
}

/**
 * The envelope check, and then the same call one level down: a payload that is
 * readable as a store can still hold an entry that is not a conversation, and
 * the page sorts on `lastSeenAt` and maps over `messages` without asking. One
 * such entry would take the whole page down on a render rather than cost itself
 * - so it is dropped here, the way the writer's own reader drops it.
 */
function asHistory(value: unknown): ChatHistoryStore {
  if (!value || typeof value !== "object") return emptyHistory();
  const candidate = value as Partial<ChatHistoryStore>;
  if (candidate.version !== 1) return emptyHistory();
  if (!candidate.conversations || typeof candidate.conversations !== "object") {
    return emptyHistory();
  }
  return { version: 1, conversations: readable(candidate.conversations) };
}

/** The entries of a stored conversation map that are conversations. */
function readable(stored: {
  [contactNo: string]: ChatHistoryConversation;
}): { [contactNo: string]: ChatHistoryConversation } {
  const conversations: { [contactNo: string]: ChatHistoryConversation } = {};
  for (const [key, conversation] of Object.entries(stored)) {
    if (isConversation(conversation)) conversations[key] = conversation;
  }
  return conversations;
}

function isConversation(value: unknown): value is ChatHistoryConversation {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<ChatHistoryConversation>;
  return (
    Array.isArray(candidate.messages) && typeof candidate.lastSeenAt === "number"
  );
}

function asMirror(value: unknown): ChatTemplateMirror {
  if (!value || typeof value !== "object") return emptyMirror();
  const candidate = value as Partial<ChatTemplateMirror>;
  if (!Array.isArray(candidate.templates)) return emptyMirror();
  return {
    updatedAt: typeof candidate.updatedAt === "string" ? candidate.updatedAt : "",
    templates: candidate.templates,
  };
}

const emptyHistory = (): ChatHistoryStore => ({ version: 1, conversations: {} });

const emptyMirror = (): ChatTemplateMirror => ({ updatedAt: "", templates: [] });

const emptySnapshot = (): HistorySnapshot => ({
  history: emptyHistory(),
  mirror: emptyMirror(),
  error: false,
});

/**
 * What the page shows with no extension around it: the sample data when the
 * address asks for it, and an honest empty state when it does not.
 */
function devSnapshot(): HistorySnapshot {
  if (typeof location !== "undefined" && location.search.includes(SEED_FLAG)) {
    return { history: seedHistory, mirror: seedMirror, error: false };
  }
  return emptySnapshot();
}

function localArea(): chrome.storage.LocalStorageArea | null {
  if (typeof chrome === "undefined") return null;
  return chrome?.storage?.local ?? null;
}

function changeEvent(): chrome.storage.StorageChangedEvent | null {
  if (typeof chrome === "undefined") return null;
  return chrome?.storage?.onChanged ?? null;
}

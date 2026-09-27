// Where a captured transcript ends up. This module is the only writer of
// "sjw:chatHistory"; the panel's history view is the only reader.
//
// The observer hands it whole batches of parsed rows, over and over, because
// the transcript re-renders constantly and there is no way to be told which of
// its rows are new. So everything here is written to be replayed: a row that is
// already stored costs a map lookup and nothing else, and a batch is one read
// and one write however many rows it carries. Scrolling a long chat must not
// turn into a write per row.
//
// The storage area is injected the way the corpus provider is, for the same
// reason: the localhost harness runs this code with no extension around it, so
// chrome cannot be assumed to exist and every access to it is guarded.
//
// Retention is eight hours, measured from when a conversation was last seen.
// The point of the capture is the shift that is happening, and a transcript
// nobody looked at all day is a liability rather than a feature.

import type {
  ChatHistoryConversation,
  ChatHistoryMessage,
  ChatHistoryStore,
  ParsedRow,
  QueueSource,
} from "./types";
import { deriveLang } from "./parser";
import { hash } from "./hash";

/** The captured history: one `ChatHistoryStore`, written whole. */
const HISTORY_KEY = "sjw:chatHistory";

/** How long a conversation outlives the last time it was seen on screen. */
const RETENTION_MS = 8 * 60 * 60 * 1000;

/** What a conversation with no readable contact number is filed under. */
const SYNTHETIC_PREFIX = "synthetic:";

/**
 * The slice of a storage area this module needs, and no more. Narrow on
 * purpose: it is what lets the tests hand in a plain object, and what lets the
 * harness run on a page where `chrome` is not a word.
 */
export interface HistoryArea {
  /**
   * The stored record for `key`, in chrome's `{ [key]: value }` shape - and a
   * graph of its own, which the caller may edit in place. That is what makes a
   * write that fails cost nothing: chrome deserializes on every read, so the
   * edits went into a copy, and any other area has to hold to the same promise.
   */
  get(key: string): Promise<unknown>;
  set(items: { [key: string]: unknown }): Promise<void>;
}

/** What the page could say about the batch being ingested, at capture time. */
export interface CaptureContext {
  /** Digits, no "#", or null when the page had not rendered it yet. */
  contactNo: string | null;
  /** Raw queue name, or "" when the page did not say. */
  queue: string;
  /**
   * Where `queue` was read. Left out means "rail", the weaker source: a queue
   * read from the interaction's own panel may correct one inferred from the
   * rail, never the other way round.
   */
  queueSource?: QueueSource;
  /** Epoch ms - the one clock reading a whole batch is settled against. */
  captureNow: number;
}

/**
 * Both calls read, edit and write the payload whole - and both are serialized
 * against each other on a chain this store keeps, so two of them in flight at
 * once can never interleave those cycles. Without that, each would snapshot the
 * same store and the later write would put back a payload that never saw the
 * earlier one's work: boot's sweep and the observer's first batch overlap by
 * design, and the conversation that lost the race would only ever come back if
 * its transcript happened to re-render. Callers may fire and forget.
 */
export interface HistoryStore {
  /** Stores everything in `rows` that is not stored already. */
  ingestBatch(ctx: CaptureContext, rows: ParsedRow[]): Promise<void>;
  /** Boot-time sweep, so an idle tab still forgets on schedule. */
  pruneExpired(now: number): Promise<void>;
}

/** Reads and writes the captured history through `area`. */
export function createHistoryStore(area: HistoryArea): HistoryStore {
  // The tail of this store's chain. Each call queues behind whatever is still
  // in flight; a rejection is absorbed here so one bad turn cannot wedge the
  // chain shut, while the caller still sees it.
  let pending: Promise<unknown> = Promise.resolve();

  const serialized = (work: () => Promise<void>): Promise<void> => {
    const done = pending.then(work);
    pending = done.catch(() => {});
    return done;
  };

  return {
    ingestBatch: (ctx, rows) => serialized(() => ingest(area, ctx, rows)),
    pruneExpired: (now) => serialized(() => sweep(area, now)),
  };
}

async function ingest(
  area: HistoryArea,
  ctx: CaptureContext,
  rows: ParsedRow[]
): Promise<void> {
  // No rows is the observer's most common call by far - a re-render that
  // touched nothing worth parsing. It must not cost a storage round trip.
  if (rows.length === 0) return;

  const contactNo = contactKey(ctx.contactNo, rows[0]);
  const store = await readStore(area);
  // Nothing is written over a store that could not be read. Retention is the
  // only thing allowed to delete a conversation, and writing this batch on top
  // of an empty fallback would delete every other conversation with it - up to
  // a whole shift, gone for good on any chat that is not currently rendering.
  // The batch itself costs nothing: the next re-render brings it back.
  if (!store) return;

  const conversation =
    store.conversations[contactNo] ?? openConversation(contactNo, ctx.captureNow);
  store.conversations[contactNo] = conversation;
  conversation.lastSeenAt = ctx.captureNow;
  // Before this batch's own queue and rows, so whatever the earlier sighting
  // knew is folded in first and this batch's reading is judged against it.
  if (ctx.contactNo !== null) adoptSynthetic(store, conversation, rows[0]);
  upgradeQueue(conversation, ctx.queue, ctx.queueSource ?? "rail");
  appendRows(conversation, contactNo, rows, ctx.captureNow);

  // Inside the same read-modify-write, so the sweep costs nothing of its own
  // and cannot race the ingest it would otherwise follow.
  prune(store, ctx.captureNow);
  await write(area, store);
}

async function sweep(area: HistoryArea, now: number): Promise<void> {
  const store = await readStore(area);
  // Same rule as the ingest, and stated rather than left to fall out of the
  // arithmetic: an unreadable store is not an empty one to write back.
  if (!store) return;
  if (prune(store, now) === 0) return;
  await write(area, store);
}

/**
 * What this batch is filed under. A conversation that has not rendered its
 * contact number yet still has to go somewhere, and its first row is the one
 * thing about it that stays put across a re-render - the transcript grows at
 * the bottom. The hash of that row is stable enough to be a key and short
 * enough to read in a log.
 */
function contactKey(contactNo: string | null, first: ParsedRow): string {
  return contactNo ?? syntheticKey(first);
}

function syntheticKey(first: ParsedRow): string {
  return SYNTHETIC_PREFIX + hash((first.rawTsLabel ?? "") + " " + first.text);
}

/**
 * Folds in the conversation this same transcript was filed under before its
 * contact number rendered, and deletes it.
 *
 * The header can render a beat after the rows, and the observer replays every
 * row on every cycle - so the first cycle that can read the number files the
 * whole transcript again under it. Left alone, the chat would sit in the store
 * twice, and every line in it would count twice towards the lines the history
 * page offers to turn into templates. The synthetic key is recomputed from this
 * batch's first row the way `contactKey` would have made it, which finds the
 * earlier entry as long as the top of the transcript is the same one.
 *
 * Messages are re-keyed to the real number, so the batch's own rows then dedup
 * against them; a message both copies hold keeps the direction upgrade. The
 * earliest sighting and the latest both survive, and the earlier entry's queue
 * is offered under the same rules as any other reading of it.
 */
function adoptSynthetic(
  store: ChatHistoryStore,
  conversation: ChatHistoryConversation,
  first: ParsedRow
): void {
  const key = syntheticKey(first);
  const earlier = store.conversations[key];
  if (!earlier || earlier === conversation) return;
  delete store.conversations[key];

  conversation.firstSeenAt = Math.min(conversation.firstSeenAt, earlier.firstSeenAt);
  conversation.lastSeenAt = Math.max(conversation.lastSeenAt, earlier.lastSeenAt);
  upgradeQueue(conversation, earlier.queue, earlier.queueSource ?? "rail");

  const byId = new Map(conversation.messages.map((message) => [message.id, message]));
  for (const message of earlier.messages) {
    const id = messageId(conversation.contactNo, message);
    const stored = byId.get(id);
    if (stored) {
      if (stored.direction === "customer" && message.direction === "agent") {
        stored.direction = "agent";
      }
      continue;
    }
    const moved: ChatHistoryMessage = { ...message, id };
    conversation.messages.push(moved);
    byId.set(id, moved);
  }
}

/**
 * A message's identity: which conversation it is in, when the page said it
 * happened, and what it said. Two rows that agree on all three are the same
 * message seen twice - and rows with no timestamp at all collapse by text,
 * which is the right call for the handful of system markers that render
 * without one.
 */
function messageId(
  contactNo: string,
  row: Pick<ParsedRow, "rawTsLabel" | "text">
): string {
  return hash(contactNo + " " + (row.rawTsLabel ?? "") + " " + row.text);
}

/** A conversation with nothing known about it yet. Its queue comes after. */
function openConversation(
  contactNo: string,
  captureNow: number
): ChatHistoryConversation {
  return {
    contactNo,
    queue: "",
    firstSeenAt: captureNow,
    lastSeenAt: captureNow,
    messages: [],
  };
}

/**
 * The queue is not always readable when the first rows arrive, so a
 * conversation can open with no queue and learn it later.
 *
 * A blank is never written over a queue, and a queue read from the rail never
 * replaces one already known: the rail can only guess which card is the one on
 * screen, and letting two guesses fight would have a conversation change
 * language halfway through on a misread card. The one rewrite allowed is a read
 * from the interaction's own panel replacing a rail-derived one - the panel
 * cannot be describing some other conversation, and the rail can, while it
 * catches up with an interaction switch. A panel read is final.
 */
function upgradeQueue(
  conversation: ChatHistoryConversation,
  queue: string,
  source: QueueSource
): void {
  if (queue === "") return;
  if (conversation.queue !== "") {
    if (source !== "panel" || conversation.queueSource === "panel") return;
  }
  conversation.queue = queue;
  conversation.queueSource = source;
  const lang = deriveLang(queue);
  if (lang) conversation.lang = lang;
  // A corrected queue that names no language takes the old one's with it,
  // rather than leaving a language behind that no queue on record says.
  else delete conversation.lang;
}

/**
 * Adds whatever in `rows` is not in the conversation already, in the order the
 * batch had them. The viewer sorts, so nothing here does.
 *
 * The map is built once and grown as rows land, which is what makes a batch
 * holding the same row twice - two identical, untimestamped lines in one
 * re-render - collapse to the single message it is.
 */
function appendRows(
  conversation: ChatHistoryConversation,
  contactNo: string,
  rows: ParsedRow[],
  captureNow: number
): void {
  const byId = new Map(conversation.messages.map((message) => [message.id, message]));

  for (const row of rows) {
    const id = messageId(contactNo, row);
    const stored = byId.get(id);

    if (stored) {
      // The one thing a re-render can teach us about a row we already have.
      // Outbound is only knowable once the delivered checkmark renders, which
      // is a beat after the row itself, so a message of ours can land looking
      // like the customer's. It is never the other way around.
      if (stored.direction === "customer" && row.direction === "agent") {
        stored.direction = "agent";
      }
      continue;
    }

    const message: ChatHistoryMessage = {
      id,
      direction: row.direction,
      senderName: row.senderName,
      text: row.text,
      // A row whose tooltip was missing or unreadable is dated to when it was
      // seen. That is late rather than wrong, and it keeps the transcript in
      // an order a human recognises.
      ts: row.parsedTs ?? captureNow,
    };
    if (row.rawTsLabel !== undefined) message.rawTsLabel = row.rawTsLabel;

    conversation.messages.push(message);
    byId.set(id, message);
  }
}

/** Drops every conversation the window has passed. Returns how many went. */
function prune(store: ChatHistoryStore, now: number): number {
  const cutoff = now - RETENTION_MS;
  let dropped = 0;
  for (const [key, conversation] of Object.entries(store.conversations)) {
    if (conversation.lastSeenAt < cutoff) {
      delete store.conversations[key];
      dropped += 1;
    }
  }
  return dropped;
}

function emptyStore(): ChatHistoryStore {
  return { version: 1, conversations: {} };
}

/**
 * The stored history, or null when the read itself failed - which is a
 * different thing from reading a store that turned out to be empty or
 * unreadable, and the only thing a caller has to refuse to write over.
 */
async function readStore(area: HistoryArea): Promise<ChatHistoryStore | null> {
  try {
    const stored = await area.get(HISTORY_KEY);
    return asStore(valueAt(stored, HISTORY_KEY));
  } catch (error) {
    // Never rethrown: an unreadable store is a feature that is off for a turn,
    // and throwing here would take the content script - and the ghost - with it.
    console.warn("SJ Wizard: could not read the captured chat history.", error);
    return null;
  }
}

async function write(area: HistoryArea, store: ChatHistoryStore): Promise<void> {
  try {
    await area.set({ [HISTORY_KEY]: store });
  } catch (error) {
    // The batch is dropped rather than retried: the observer replays the whole
    // transcript on the next mutation anyway, so the next write picks it up.
    console.warn("SJ Wizard: could not store the captured chat.", error);
  }
}

/** The value under `key` in whatever shape the area handed back. */
function valueAt(stored: unknown, key: string): unknown {
  if (!stored || typeof stored !== "object") return undefined;
  return (stored as { [name: string]: unknown })[key];
}

/**
 * Whatever came out of storage, as a store. A payload this build cannot read -
 * half-written, hand-edited, or left by a version that filed things
 * differently - is replaced rather than repaired: there is no migration to
 * write yet, and eight hours of transcripts is not worth guessing over.
 *
 * The same stance is taken one level down, per conversation: a readable
 * envelope can still hold an entry that is not a conversation, and everything
 * downstream of here reads its `messages` and its `lastSeenAt` without asking.
 * One bad entry would otherwise throw inside the ingest - which the chain
 * absorbs, quietly, on every batch from then on, so the whole capture would go
 * dark over a neighbour it never touched.
 */
function asStore(value: unknown): ChatHistoryStore {
  if (!value || typeof value !== "object") return emptyStore();
  const candidate = value as Partial<ChatHistoryStore>;
  if (candidate.version !== 1) return emptyStore();
  if (!candidate.conversations || typeof candidate.conversations !== "object") {
    return emptyStore();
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

/**
 * The two fields nothing downstream checks before using: the sweep compares
 * `lastSeenAt`, the append maps over `messages`. The rest is left alone - a
 * conversation missing its queue reads as one whose rail was never legible,
 * which is a state the store writes on purpose.
 */
function isConversation(value: unknown): value is ChatHistoryConversation {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<ChatHistoryConversation>;
  return (
    Array.isArray(candidate.messages) && typeof candidate.lastSeenAt === "number"
  );
}

/**
 * An area that lives as long as the page does. The dev and harness fallback.
 *
 * It clones on the way out because chrome does, for free, by deserializing.
 * An area that handed back the object it is holding would let a read-modify-
 * write land its edits before the write - and a fallback that stores what a
 * failed write was supposed to drop is a fallback that hides the bug.
 */
function memoryArea(): HistoryArea {
  const cells: { [key: string]: unknown } = {};
  return {
    get: async (key) => ({ [key]: structuredClone(cells[key]) }),
    set: async (items) => {
      Object.assign(cells, items);
    },
  };
}

/** chrome.storage.local, when there is a chrome to ask. */
function chromeArea(): HistoryArea | null {
  if (typeof chrome === "undefined") return null;
  const local = chrome?.storage?.local ?? null;
  if (!local) return null;
  return {
    get: (key) => local.get(key),
    set: (items) => local.set(items),
  };
}

let resolvedArea: HistoryArea | null = null;

/**
 * The area to build the production store on. Memoized, because the fallback
 * only holds anything if everyone is handed the same one.
 */
export function historyArea(): HistoryArea {
  if (!resolvedArea) resolvedArea = chromeArea() ?? memoryArea();
  return resolvedArea;
}

/**
 * Lets the local harness look at what the capture has stored, so the observer
 * can be watched working against a page with no extension and no side panel
 * behind it. Read-only, and a clone, so poking at what it returns cannot get
 * back into the store.
 *
 * Same caveat as `__sjwInsertProbe`: only reachable when the harness loads the
 * built script itself, because the copy the extension injects runs in an
 * isolated world whose window the page cannot see. Inert everywhere without a
 * DOM, which is what keeps the node tests from ever meeting it.
 *
 * Null rather than an empty store when the read failed, so the harness can tell
 * "nothing captured yet" from "storage would not answer".
 *
 *   await __sjwCaptureProbe()
 */
if (typeof window !== "undefined" && window.location?.hostname === "localhost") {
  const global = window as unknown as Record<string, unknown>;
  global.__sjwCaptureProbe = async (): Promise<ChatHistoryStore | null> =>
    structuredClone(await readStore(historyArea()));
}

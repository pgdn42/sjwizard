// Shared types for the chat-history capture.
//
// This module is the source of truth for what a captured conversation looks
// like in storage: the content script writes `ChatHistoryStore` to
// chrome.storage.local under "sjw:chatHistory" and the panel's history view
// reads it back. Both sides of that contract live here so neither has to
// describe it twice.
//
// It must stay dependency-free. The content script is bundled as a classic
// script, so panel code may only ever `import type` across that boundary -
// which is free, because every declaration here erases at compile time.

/** Who a message came from. The customer's side, or ours. */
export type ChatDirection = "agent" | "customer";

/** The language a conversation was held in, as encoded in the queue name. */
export type ChatLang = "en" | "se";

/**
 * Where a queue name was read. "panel" came from inside the interaction's own
 * subtree, so it can only belong to the conversation on screen. "rail" was
 * worked out from the left rail - a marked card, or the only webchat there -
 * which is an inference about which card is the one being viewed, and can be
 * wrong while the rail catches up with an interaction switch.
 */
export type QueueSource = "panel" | "rail";

export interface ChatHistoryMessage {
  id: string;
  direction: ChatDirection;
  /** As rendered. Empty on bot and system rows, which have no sender. */
  senderName: string;
  /** The rendered text, with its interior newlines intact. */
  text: string;
  /** The row's own timestamp when it had a readable one, capture time if not. */
  ts: number;
  /** The timestamp tooltip's label, verbatim, when the row carried one. */
  rawTsLabel?: string;
}

export interface ChatHistoryConversation {
  /** Digits, no "#" - e.g. "709359278306". May be "synthetic:<hash>". */
  contactNo: string;
  /** Raw queue name, e.g. "SJ_CI_EN_App". Empty when it was unreadable. */
  queue: string;
  /**
   * Where `queue` was read. Absent on a blank queue, and on anything stored
   * before the source was tracked - which reads as "rail", the weaker of the
   * two, so a panel read can still correct it.
   */
  queueSource?: QueueSource;
  /** Derived from `queue`; absent when the queue name does not say. */
  lang?: ChatLang;
  /** Epoch ms. */
  firstSeenAt: number;
  /** Epoch ms. The anchor the retention window is measured from. */
  lastSeenAt: number;
  messages: ChatHistoryMessage[];
}

export interface ChatHistoryStore {
  version: 1;
  conversations: { [contactNo: string]: ChatHistoryConversation };
}

/**
 * One transcript row, read off the page. It is not a message yet: the store
 * gives it an id and settles its timestamp, because only the store knows when
 * the row was seen and what came before it.
 */
export interface ParsedRow {
  direction: ChatDirection;
  senderName: string;
  text: string;
  /** Verbatim tooltip label; absent when the row rendered none. */
  rawTsLabel?: string;
  /** Epoch ms, or null when the label was missing or unreadable. */
  parsedTs: number | null;
}

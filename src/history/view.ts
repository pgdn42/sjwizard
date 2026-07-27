// Everything the history page shows that is a function of stored data alone.
//
// The capture writes what the transcript said; this module decides what a
// human reads off it - which conversation comes first, what a row without a
// sender is called, how a timestamp is spelled. Keeping that here rather than
// in the components is what makes the rules testable: they are the part of the
// page that can be wrong in a way a screenshot would not show.
//
// Types are imported TYPE-ONLY, and must stay that way: the capture modules
// they come from are bundled into a content script, and a value import from
// this side of the extension would put page code in that bundle.

import type {
  ChatHistoryConversation,
  ChatHistoryMessage,
} from "../content/capture/types";

/** What the store files a conversation under when it read no contact number. */
const SYNTHETIC_PREFIX = "synthetic:";

/** Fixed, so a date reads the same on a Swedish machine as on an English one. */
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/**
 * The sidebar's order: whatever was on screen most recently, first. Sorting is
 * stable, so two conversations last seen in the same millisecond - one capture
 * batch touching both - keep the order they came in with instead of swapping
 * places on every re-render.
 *
 * Returns a new array. The snapshot in state is never sorted in place.
 */
export function sortConversations(
  conversations: ChatHistoryConversation[]
): ChatHistoryConversation[] {
  return [...conversations].sort((a, b) => b.lastSeenAt - a.lastSeenAt);
}

/**
 * The transcript's order: oldest first, the way it was read. Also stable, which
 * is what matters most here - CXone timestamps a row to the minute, so a whole
 * exchange can share one `ts` and only the capture order tells them apart.
 */
export function sortMessages(
  messages: ChatHistoryMessage[]
): ChatHistoryMessage[] {
  return [...messages].sort((a, b) => a.ts - b.ts);
}

/**
 * What a conversation is called. A synthetic key is the hash the store invented
 * for a conversation whose contact number had not rendered yet: it identifies
 * the conversation but says nothing to the person reading it, so it is named
 * rather than shown. A missing key is the same situation, badly.
 */
export function conversationTitle(contactNo: string): string {
  if (contactNo === "" || contactNo.startsWith(SYNTHETIC_PREFIX)) {
    return "Unknown contact";
  }
  return "#" + contactNo;
}

/**
 * The sidebar chips: the queue a conversation came in on, and the language it
 * was held in. The language is derived from the queue name and is repeated on
 * purpose - the queue is the detail, the language is the thing being scanned
 * for. A conversation whose rail was never readable gets neither.
 */
export function chipFor(conversation: ChatHistoryConversation): string[] {
  const chips: string[] = [];
  const queue = conversation.queue.trim();
  if (queue !== "") chips.push(queue);
  if (conversation.lang) chips.push(conversation.lang.toUpperCase());
  return chips;
}

/**
 * When a conversation ran, as `HH:MM–HH:MM`. Read off the earliest and latest
 * timestamps rather than the ends of the array, so it does not depend on the
 * caller having sorted first.
 *
 * Both ends get dated when they fall on different days - `27 Jul 23:59–28 Jul
 * 00:03` - for the same reason the bubbles do: a bare `08:44–00:03` reads as a
 * chat that went backwards, and the sidebar is where that lands first.
 */
export function timeRange(messages: ChatHistoryMessage[]): string {
  if (messages.length === 0) return "";

  let earliest = messages[0].ts;
  let latest = messages[0].ts;
  for (const message of messages) {
    if (message.ts < earliest) earliest = message.ts;
    if (message.ts > latest) latest = message.ts;
  }

  const dated = calendarDay(earliest) !== calendarDay(latest);
  return formatBubbleTime(earliest, dated) + "–" + formatBubbleTime(latest, dated);
}

/**
 * The line under a sidebar row. The customer's first message is what makes a
 * conversation recognisable - ours is a greeting every time - so it is what the
 * row shows, falling back to whatever was said first when the customer has not
 * written yet. Interior whitespace collapses because the row is one line and
 * the message may well not be.
 */
export function previewLine(messages: ChatHistoryMessage[]): string {
  const ordered = sortMessages(messages);
  const first =
    ordered.find((message) => message.direction === "customer") ?? ordered[0];
  if (!first) return "";
  return first.text.replace(/\s+/g, " ").trim();
}

/**
 * Who a bubble is from. Bot greetings, queue positions and system notices
 * arrive on our side of the transcript with no sender at all, and calling them
 * Bot is the difference between "the agent said this" and "this happened".
 * A nameless customer row needs no such rescue: the side it is on says it.
 */
export function bubbleLabel(message: ChatHistoryMessage): string {
  const name = message.senderName.trim();
  if (name !== "") return name;
  return message.direction === "agent" ? "Bot" : "";
}

/**
 * Whether a conversation started on one day and carried on into another - a
 * night shift, or a chat left open. When it did, every one of its bubbles gets
 * dated, because a bare `HH:MM` stops meaning anything the moment two of them
 * can be a day apart.
 */
export function spansMultipleDays(messages: ChatHistoryMessage[]): boolean {
  if (messages.length < 2) return false;

  let earliest = messages[0].ts;
  let latest = messages[0].ts;
  for (const message of messages) {
    if (message.ts < earliest) earliest = message.ts;
    if (message.ts > latest) latest = message.ts;
  }

  return calendarDay(earliest) !== calendarDay(latest);
}

/**
 * A bubble's timestamp: `HH:MM`, or `D MMM HH:MM` in a conversation that spans
 * days. `spansDays` comes from `spansMultipleDays` on the whole conversation -
 * either all its bubbles carry a date or none of them do.
 */
export function formatBubbleTime(ts: number, spansDays: boolean): string {
  const time = clockTime(ts);
  if (!spansDays) return time;

  const when = new Date(ts);
  return when.getDate() + " " + MONTHS[when.getMonth()] + " " + time;
}

/**
 * `HH:MM` on a 24-hour clock, in the machine's own timezone. Written out by
 * hand rather than through `toLocaleTimeString`, so the format is one thing
 * everywhere: the page is in English, but the machines running it are not.
 */
function clockTime(ts: number): string {
  const when = new Date(ts);
  return (
    String(when.getHours()).padStart(2, "0") +
    ":" +
    String(when.getMinutes()).padStart(2, "0")
  );
}

/** Which local calendar day a timestamp fell on. */
function calendarDay(ts: number): string {
  const when = new Date(ts);
  return when.getFullYear() + "-" + when.getMonth() + "-" + when.getDate();
}

// Reads the CXone transcript off the page: one rendered row into plain data,
// plus the two bits of page context that say which conversation the rows
// belong to. Pure - no storage, no observer, no chrome.*, nothing written back
// to the DOM. The capture is read-only by design.
//
// Everything here keys off structure and off the data-testids CXone ships for
// its own tests. Nothing keys off the `css-*` classes: those are MUI build
// hashes that change with every workspace release, so a parser that read them
// would break on a deploy nobody here gets told about. `fixtures.ts` carries a
// row with every hash renamed, and the tests hold this promise to it.
//
// `textContent` is used throughout, never `innerText`: the transcript keeps
// real newlines in its text nodes, and textContent is the only one of the two
// that reads them without asking the browser to lay the page out first.

import type { ChatDirection, ChatLang, ParsedRow } from "./types";

/** The block holding the sender name and the tag button. One per row. */
const SENDER_BLOCK = ".placeIcontoRight";

/** The block holding the relative time - and, outbound, the delivered check. */
const TIMESTAMP = '[data-testid="timestamp"]';

/** The tooltip inside it, whose aria-label is the only absolute time there is. */
const TIMESTAMP_TOOLTIP = '[data-testid="timestamp-tooltip"]';

/**
 * Rich media in a message body: a link preview, an image, an attachment card.
 * All of them render as a MUI card, which is what this looks for.
 *
 * A bare `[role="img"]` used to be read as one too, and it is too wide: the
 * role is what an inline graphic beside real text carries - an emoji the
 * workspace renders as an svg - and a row like that has a sentence in it that
 * the transcript would otherwise lose. The card's own media area carries the
 * role as well, so nothing about the link preview turns on it.
 */
const CARD_MEDIA = '[class*="MuiCard-root"]';

/**
 * Reads one transcript row. Returns null for anything that is not a message
 * worth keeping: a row that carries no text of its own (a link preview renders
 * a card, and its "text" is a link title nobody typed), an empty body, or an
 * element that is not a single row at all.
 *
 * The caller may hand in the row body or either of the wrappers the message
 * list puts around it - the observer sees whichever one the workspace mutated.
 */
export function parseRow(el: Element): ParsedRow | null {
  const body = rowBody(el);
  if (!body) return null;

  const content = findContentArea(body);
  if (!content) return null;
  if (containsMatch(content, CARD_MEDIA)) return null;

  const text = textOf(content);
  if (!text) return null;

  const label = tooltipLabel(body);
  const row: ParsedRow = {
    direction: readDirection(body),
    senderName: readSenderName(body),
    text,
    parsedTs: label === null ? null : parseTsLabel(label),
  };
  // Carried even when it could not be parsed: it is still everything the page
  // said about when this message happened.
  if (label !== null) row.rawTsLabel = label;
  return row;
}

/**
 * The element the rest of the parse is scoped to: the wrapper that holds the
 * sender block directly. More than one sender block means we were handed a
 * list of rows rather than a row, and none of the reads below would mean
 * anything on it.
 */
function rowBody(el: Element): Element | null {
  const blocks = el.querySelectorAll(SENDER_BLOCK);
  if (blocks.length !== 1) return null;
  return blocks[0].parentElement;
}

/**
 * Outbound rows render a delivered checkmark beside the timestamp; inbound
 * rows render nothing there. The check is scoped strictly to the timestamp's
 * own parent, because the tag button inside the sender block is an svg too and
 * counting it would make every row in the transcript look like ours.
 *
 * A row with no timestamp block cannot be shown to be outbound, and guessing
 * wrong in that direction would put words in the agent's mouth - so it reads
 * as the customer's.
 */
function readDirection(body: Element): ChatDirection {
  const timestamp = body.querySelector(TIMESTAMP);
  const block = timestamp?.parentElement;
  if (!block) return "customer";
  const check = Array.from(block.children).find(
    (child) => child !== timestamp && child.tagName.toLowerCase() === "svg"
  );
  return check ? "agent" : "customer";
}

/**
 * The first child div of the sender block. Bot and system rows render a single
 * space there, which is a blank sender and not a name. Only the edges are
 * trimmed: what a customer put inside their own display name is theirs.
 */
function readSenderName(body: Element): string {
  const block = body.querySelector(SENDER_BLOCK);
  const name = block
    ? Array.from(block.children).find(
        (child) => child.tagName.toLowerCase() === "div"
      )
    : null;
  return name ? textOf(name) : "";
}

/**
 * The row body holds, in order: the sender block, the message content, an
 * often-empty status area, and the timestamp block. Only two of those four can
 * be named from the markup, so the content is found as the first child that is
 * neither of them and has something rendered in it - the status area is a bare
 * div distinguished by nothing but a build hash, and hashes are exactly what
 * this parser refuses to read.
 */
function findContentArea(body: Element): Element | null {
  for (const child of Array.from(body.children)) {
    if (containsMatch(child, SENDER_BLOCK)) continue;
    if (containsMatch(child, TIMESTAMP)) continue;
    if (!textOf(child)) continue;
    return child;
  }
  return null;
}

/** The tooltip's label, verbatim, or null when the row rendered no tooltip. */
function tooltipLabel(body: Element): string | null {
  const tooltip = body.querySelector(TIMESTAMP_TOOLTIP);
  return tooltip?.getAttribute("aria-label") ?? null;
}

/** True when `el` is, or holds, something matching `selector`. */
function containsMatch(el: Element, selector: string): boolean {
  return el.matches(selector) || el.querySelector(selector) !== null;
}

/** Rendered text with its edges trimmed and its interior left alone. */
function textOf(el: Element): string {
  return (el.textContent ?? "").trim();
}

/** The en-US clock the workspace renders in the tooltip: `MM/DD/YY h:mm AM`. */
const TS_LABEL = /^(\d{2})\/(\d{2})\/(\d{2}) (\d{1,2}):(\d{2}) (AM|PM)$/;

/**
 * The tooltip is the only absolute time in the transcript - what is on screen
 * is relative ("19 minutes ago") and would be worthless the moment it is
 * stored. It carries no zone, because the workspace renders it in the agent's
 * own time, which is the browser's: local time is the right reading.
 *
 * The range check is not distrust of CXone. It is what stops a label the
 * pattern happens to accept ("13/45/26 99:99 AM") from rolling over into a
 * perfectly real epoch and dating a message to a day that never happened - a
 * transcript sorted by that is worse than one with a missing timestamp.
 *
 * Exported for its own tests; `parseRow` is its only other caller.
 */
export function parseTsLabel(label: string): number | null {
  const match = TS_LABEL.exec(label);
  if (!match) return null;

  const [, mm, dd, yy, hh, mi, meridiem] = match;
  const month = Number(mm);
  const day = Number(dd);
  const hour12 = Number(hh);
  const minute = Number(mi);
  if (month < 1 || month > 12) return null;
  if (hour12 < 1 || hour12 > 12) return null;
  if (minute > 59) return null;

  const hour = (hour12 % 12) + (meridiem === "PM" ? 12 : 0);
  const at = new Date(2000 + Number(yy), month - 1, day, hour, minute);
  // A day the month does not have rolls over into the next one rather than
  // being refused, so the date it landed on is what gives it away. The clock
  // is range-checked instead of round-tripped, because the one hour a year
  // that daylight saving skips would fail a round trip on a real label.
  if (at.getMonth() !== month - 1 || at.getDate() !== day) return null;
  return at.getTime();
}

/** The contact number as the header renders it: `#709359278306`. */
const CONTACT_NO = /^#(\d+)$/;

/** Workspace tab ids embed the same number: `elevated-tab-709359278306`. */
const TAB_ID_PREFIX = "elevated-tab-";

/**
 * The contact number is what a captured conversation is filed under. Two
 * places on the page carry it. The header wins because it belongs to the
 * interaction actually being viewed; the tab id is the fallback for before the
 * header has rendered.
 *
 * `elevated-tab-panel-<n>` shares the tab's id prefix and is not a tab, which
 * is what the all-digits suffix is there to reject.
 */
export function readContactNo(root: ParentNode): string | null {
  for (const span of Array.from(root.querySelectorAll("span"))) {
    const match = CONTACT_NO.exec(textOf(span));
    if (match) return match[1];
  }

  const tabs = Array.from(root.querySelectorAll(`[id^="${TAB_ID_PREFIX}"]`)).filter(
    (tab) => /^\d+$/.test(tab.id.slice(TAB_ID_PREFIX.length))
  );
  const tab =
    tabs.find((candidate) => candidate.getAttribute("aria-selected") === "true") ??
    tabs[0];
  return tab ? tab.id.slice(TAB_ID_PREFIX.length) : null;
}

/** Every assigned interaction gets a card in the left rail. */
const INTERACTION_CARD = '[data-testid^="interaction-"]';

/** The card body inside it. The transcript panel has no such thing. */
const CONTACT_CARD = '[data-testid^="contact-card"]';

/** What the channel icon's <title> says on a webchat. */
const INBOUND_CHAT = "Inbound Chat";

/** A queue name is an underscore-joined identifier: `SJ_CI_EN_App`. */
const QUEUE_NAME = /^[A-Za-z0-9]+(?:_[A-Za-z0-9]+)+$/;

/**
 * The queue the conversation on screen came in on. An agent can have several
 * interactions assigned at once, so this either knows which card is the one
 * being viewed or it says nothing: a wrong queue would file a conversation
 * under the wrong language and mine templates from it in the wrong one.
 *
 * The card marked by the workspace is believed first. Failing that, a single
 * webchat in the rail can only be this one. Two webchats and no marking is a
 * question this cannot answer, and it does not guess.
 */
export function readQueue(root: ParentNode): string {
  const cards = interactionCards(root);

  const selected = cards.find(isSelected);
  if (selected) return queueLabel(selected);

  const chats = cards.filter((card) => channelName(card) === INBOUND_CHAT);
  return chats.length === 1 ? queueLabel(chats[0]) : "";
}

/**
 * The cards in the rail. `data-testid="interaction-space"` - the transcript
 * panel, which wraps the whole conversation - shares the prefix, so a card also
 * has to carry a card body; the panel carries rows instead.
 */
function interactionCards(root: ParentNode): Element[] {
  return Array.from(root.querySelectorAll(INTERACTION_CARD)).filter(
    (card) => card.querySelector(CONTACT_CARD) !== null
  );
}

/**
 * Whether the workspace marked this card as the interaction on screen. Which
 * aria state it uses has moved between releases, so both are read - and
 * `aria-current="false"` is a real value that means the opposite.
 */
function isSelected(card: Element): boolean {
  if (card.getAttribute("aria-selected") === "true") return true;
  const current = card.getAttribute("aria-current");
  return current !== null && current !== "false";
}

/** What the card's channel icon calls itself, e.g. "Inbound Chat". */
function channelName(card: Element): string {
  const title = card.querySelector("svg title");
  return title ? textOf(title) : "";
}

/**
 * The queue name on a card. Nothing on the card identifies it - no testid, and
 * only build hashes for classes - so it is found by its shape: SJ's queues are
 * underscore-joined identifiers, and nothing else the card renders (a contact
 * name, an age like "19 min", the word "Card") looks like one. The aria-label
 * the workspace puts it in is preferred over the text, because that is the one
 * place it appears unabbreviated.
 *
 * A card that rendered without one reads as "", never as a guess.
 */
function queueLabel(card: Element): string {
  for (const el of Array.from(card.querySelectorAll("[aria-label]"))) {
    const label = (el.getAttribute("aria-label") ?? "").trim();
    if (QUEUE_NAME.test(label)) return label;
  }
  for (const el of Array.from(card.querySelectorAll("p, span, div"))) {
    const text = textOf(el);
    if (QUEUE_NAME.test(text)) return text;
  }
  return "";
}

/**
 * SJ encodes the language in the queue name: `SJ_CI_EN_App` is the English
 * webchat. Case-sensitive on purpose - the segment is an SJ naming convention,
 * and lowercasing first would let an unrelated "_en_" somewhere in a queue name
 * decide what language a whole conversation gets treated as.
 */
export function deriveLang(queue: string): ChatLang | undefined {
  if (queue.includes("_EN_")) return "en";
  if (queue.includes("_SE_")) return "se";
  return undefined;
}

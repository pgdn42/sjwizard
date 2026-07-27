// The part of the history page that reads the shift back to whoever worked it:
// which lines they typed again, and again, and once more after that.
//
// A line said three times is a template nobody has written down yet, and the
// whole point of keeping the transcripts is to find those without asking the
// agent to notice them. What makes that possible is one normalization: the
// same sentence sent twice is never quite the same string - a capital here, a
// line break where a space was, an å that arrived as an a with a ring on it -
// so every comparison in this module goes through `normalizeKey`, and so does
// every template it is compared against.
//
// Everything here is pure. The page hands it a storage snapshot and gets a
// list back; nothing is cached, because the strip has to fall silent the
// moment a suggestion becomes a template, and the cheapest way to guarantee
// that is to have nothing to invalidate.
//
// Types come from the capture and autocomplete modules TYPE-ONLY, as they must:
// both are bundled into content scripts, and a value import from this side of
// the extension would put page code in one of those bundles.

import type {
  ChatHistoryMessage,
  ChatHistoryStore,
  ChatLang,
} from "../content/capture/types";
import type { ChatTemplateMirror } from "../content/autocomplete/types";
import type { ChatTemplateData } from "../types";

/**
 * Senders that arrive on our side of the transcript and are not an agent
 * writing. The survey service asks its own question at the end of every chat,
 * so it out-repeats everything a human could say - and none of it is a
 * template. Compared against the trimmed sender name.
 */
export const IGNORED_SERVICE_SENDERS: readonly string[] = [
  "Satisfaction Survey Service",
];

/** A line that repeats, and the most recent time it was said. */
export interface Suggestion {
  /** The normalized form the count was grouped under. Unique in the list. */
  key: string;
  count: number;
  /** The most recent occurrence, exactly as it was sent. */
  text: string;
  /** The language of the conversation that occurrence came from, if known. */
  lang?: ChatLang;
}

/** Repeats below this are coincidence; above it, habit. */
const THRESHOLD = 2;

/** How many suggestions the strip can hold before it stops being scannable. */
const MAX_SUGGESTIONS = 10;

/**
 * The one comparison key, used for message text and template content alike -
 * which is what lets a saved template silence the line it was made from.
 * Composed first, because the same Swedish vowel reaches storage both ways;
 * then trimmed, whitespace-collapsed and case-folded, because none of those
 * differences is a different sentence.
 */
export function normalizeKey(s: string): string {
  return s.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Whether a row is a line an agent wrote - the only kind worth turning into a
 * template. The customer's side is context. A row with no sender at all is the
 * bot, the queue position or a system notice, which arrive on our side and are
 * not ours. The named services are not writing either.
 *
 * Both the miner and the transcript ask this, and they have to agree: a bubble
 * offering a Save button for a line the strip would never count is the same
 * bug seen twice.
 */
export function isPromotable(message: ChatHistoryMessage): boolean {
  if (message.direction !== "agent") return false;
  const sender = message.senderName.trim();
  if (sender === "") return false;
  return !IGNORED_SERVICE_SENDERS.includes(sender);
}

/**
 * What the whole stored history repeats, most repeated first. A line already
 * saved as a template in either language is left out, so the strip empties
 * itself as its suggestions get taken; ties go to whatever was said most
 * recently, which is the one still fresh in mind.
 */
export function mineSuggestions(
  history: ChatHistoryStore,
  mirror: ChatTemplateMirror
): Suggestion[] {
  const saved = savedKeys(mirror);
  const groups = new Map<string, Group>();

  for (const conversation of Object.values(history.conversations)) {
    for (const message of conversation.messages) {
      if (!isPromotable(message)) continue;

      const key = normalizeKey(message.text);
      if (saved.has(key)) continue;

      const group = groups.get(key);
      if (!group) {
        groups.set(key, {
          key,
          count: 1,
          text: message.text,
          ts: message.ts,
          lang: conversation.lang,
        });
        continue;
      }

      group.count += 1;
      // Strictly later, so two occurrences sharing a timestamp - CXone stamps
      // to the minute - leave the one already found showing.
      if (message.ts > group.ts) {
        group.text = message.text;
        group.ts = message.ts;
        group.lang = conversation.lang;
      }
    }
  }

  return [...groups.values()]
    .filter((group) => group.count > THRESHOLD)
    .sort((a, b) => b.count - a.count || b.ts - a.ts)
    .slice(0, MAX_SUGGESTIONS)
    .map(({ key, count, text, lang }) => ({ key, count, text, lang }));
}

/**
 * What a promoted line arrives in the template modal as. There is no id on
 * purpose: the modal reads one to decide between an update and a create, so
 * leaving it off is what makes a promotion a new template rather than a
 * silent overwrite of whichever one happened to be open last.
 *
 * The text goes in the language the conversation was held in - and in Swedish
 * when the queue name never said, because Swedish is the ordinary case and the
 * modal requires the Swedish content to be filled before it will save. The
 * labels stay empty: naming the template is the one thing the agent has to do,
 * and the modal will not let them past it.
 */
export function promotionPrefill(
  text: string,
  lang: ChatLang | undefined,
  ownerId: string
): ChatTemplateData {
  const english = lang === "en";
  return {
    labelSE: "",
    contentSE: english ? "" : text,
    labelEN: "",
    contentEN: english ? text : "",
    visibility: "private",
    ownerId,
    completeWhole: false,
    triggersSE: [],
    triggersEN: [],
  };
}

/** One line being counted, plus where its display form comes from. */
interface Group {
  key: string;
  count: number;
  text: string;
  /** The timestamp `text` and `lang` were taken from: the latest so far. */
  ts: number;
  lang?: ChatLang;
}

/**
 * Every template content already saved, keyed the same way the messages are.
 * Both languages go in one set: a line is a template if it is a template in
 * either. The contents are read defensively because the mirror comes out of
 * storage, where a half-written entry can be anything at all.
 */
function savedKeys(mirror: ChatTemplateMirror): Set<string> {
  const keys = new Set<string>();
  for (const template of mirror.templates) {
    for (const content of [template?.contentSE, template?.contentEN]) {
      if (typeof content === "string") keys.add(normalizeKey(content));
    }
  }
  return keys;
}

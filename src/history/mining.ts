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
// Normalizing only gets as far as the same sentence typed the same way. What
// an agent actually does is type it from memory, so the third time round a
// comma has become a full stop and `strax` has become `snart` - three lines
// said twice each where the strip should be showing one line said six times.
// So above the exact key sits a looser comparison: two lines are the same line
// when they are built from mostly the same words. It only ever runs on lines
// long enough for that to mean something, and it clusters greedily against one
// founding line per cluster rather than against every member, because a chain
// of small drifts must not be allowed to walk a cluster somewhere its founder
// would never have gone.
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
import { guessLineLang } from "../utils/lineLang";

/**
 * Senders that arrive on our side of the transcript and are not an agent
 * writing. The survey service asks its own question at the end of every chat,
 * so it out-repeats everything a human could say - and none of it is a
 * template. Compared against the trimmed sender name.
 */
export const IGNORED_SERVICE_SENDERS: readonly string[] = [
  "Satisfaction Survey Service",
];

/** One wording of a line, counted on its own. */
export interface Variant {
  /** The normalized form this wording's count was grouped under. */
  key: string;
  count: number;
  /** The most recent occurrence, exactly as it was sent. */
  text: string;
  /**
   * The language most of its occurrences were held in, going by their
   * conversations' queues - the latest of those on a tie, and undefined only
   * when no occurrence came from a queue that said.
   */
  lang?: ChatLang;
  /** The timestamp `text` was taken from: the latest so far. */
  ts: number;
}

/**
 * A line that repeats, in every wording it repeats in. What the strip shows is
 * the wording said most - `key`, `text` and `lang` are all that one's - over a
 * count that is all of them together.
 */
export interface Suggestion {
  /** The representative's key. Unique in the list. */
  key: string;
  /** Summed across the variants. */
  count: number;
  /** The representative's most recent occurrence, exactly as it was sent. */
  text: string;
  /** The representative's language, decided the way `Variant.lang` is. */
  lang?: ChatLang;
  /**
   * Most repeated first, most recent of a tie - so `variants[0]` is the
   * representative the three fields above were taken from. Never empty.
   */
  variants: Variant[];
}

/** Repeats below this are coincidence; above it, habit. */
const THRESHOLD = 2;

/** How many suggestions the strip can hold before it stops being scannable. */
const MAX_SUGGESTIONS = 10;

/**
 * The share of words two lines have to have in common before they count as the
 * same line said twice. High, because the cost of the two directions is not
 * the same: two near-identical suggestions side by side is untidy, but one
 * suggestion standing for two sentences that mean different things is wrong.
 */
const FUZZY_THRESHOLD = 0.8;

/**
 * The shortest line the loose comparison will touch. Below four words a single
 * word is most of the sentence, and `Hej då!` and `Hej igen!` are one word
 * apart in the arithmetic and opposite ends of a conversation in fact. Short
 * lines still group, but only with lines they match exactly.
 */
const MIN_FUZZY_WORDS = 4;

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
 *
 * Counting happens twice: once on the exact key, then again across the
 * wordings that turn out to be the same line loosely worded. A template
 * silences the whole cluster it matches, however far down it - the agent has
 * that sentence saved, and being offered the version of it they typed on a bad
 * day is exactly the noise the strip is supposed to not be.
 *
 * `promoted` is the other way a cluster falls silent: a wording the agent has
 * already saved a template from, whatever the template ended up saying. The
 * page is built around generalizing a line before saving it - the name out,
 * the time out - and a generalized template no longer reads as the line it
 * was made from, so matching on text alone would put the card straight back.
 * It is asked per variant key, so the miner never learns how the page
 * remembers.
 */
export function mineSuggestions(
  history: ChatHistoryStore,
  mirror: ChatTemplateMirror,
  promoted: (key: string) => boolean = () => false
): Suggestion[] {
  const saved = savedLines(mirror);

  return clusterVariants(countExactRepeats(history))
    .filter((cluster) => !isSilenced(cluster, saved))
    .filter((cluster) => !cluster.variants.some((v) => promoted(v.key)))
    .filter((cluster) => cluster.count > THRESHOLD)
    .sort((a, b) => b.count - a.count || b.ts - a.ts)
    .slice(0, MAX_SUGGESTIONS)
    .map(({ variants, count }) => {
      const { key, text, lang } = variants[0];
      return { key, count, text, lang, variants };
    });
}

/**
 * What a promoted line arrives in the template modal as. There is no id on
 * purpose: the modal reads one to decide between an update and a create, so
 * leaving it off is what makes a promotion a new template rather than a
 * silent overwrite of whichever one happened to be open last.
 *
 * The text goes in the language it is written in, read off the text itself:
 * a queue says only where a chat was routed, and an English reply on a Swedish
 * queue is an English line. Only when the text will not say does the
 * conversation's language decide - and Swedish when neither does, because
 * Swedish is the ordinary case. The modal saves a template in either language
 * or both, so whichever side the line lands on is enough to save it. The
 * labels stay empty: naming the template is the one thing the agent has to do,
 * and the modal will not let them past it.
 */
export function promotionPrefill(
  text: string,
  lang: ChatLang | undefined,
  ownerId: string
): ChatTemplateData {
  const english = (guessLineLang(text) ?? lang ?? "se") === "en";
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

/** The wordings of one line, and the one they are all measured against. */
interface Cluster {
  /**
   * Most repeated first, most recent of a tie. `variants[0]` founded the
   * cluster and is the only member anything is ever compared to.
   */
  variants: Variant[];
  /** The founder's words, held so they are counted once and not per comparison. */
  words: Set<string>;
  /** Summed over the variants. */
  count: number;
  /** The last time anything in the cluster was said. */
  ts: number;
}

/** A saved template content, ready to be compared both ways. */
interface SavedLine {
  key: string;
  words: Set<string>;
}

/**
 * How often one wording was said in each language its conversations knew, and
 * which known language it was said in last - the tie-break.
 */
interface LangTally {
  en: number;
  se: number;
  latest?: ChatLang;
  latestTs: number;
}

/**
 * Every promotable line in the history, counted under its exact key, ordered
 * the way the clustering below needs to read them: most repeated first, most
 * recent of a tie, so that whichever wording an agent settled on is the one
 * every other wording gets measured against.
 *
 * The text shown is the latest occurrence's, but the language is a vote. One
 * sentence said in two English chats and then once in a Swedish-queued one is
 * still an English sentence, and a chat whose queue said nothing knows nothing
 * about it - so it does not get to erase what the others knew.
 */
function countExactRepeats(history: ChatHistoryStore): Variant[] {
  const groups = new Map<string, Variant>();
  const tallies = new Map<string, LangTally>();

  for (const conversation of Object.values(history.conversations)) {
    for (const message of conversation.messages) {
      if (!isPromotable(message)) continue;

      const key = normalizeKey(message.text);
      tally(tallies, key, conversation.lang, message.ts);

      const group = groups.get(key);
      if (!group) {
        groups.set(key, { key, count: 1, text: message.text, ts: message.ts });
        continue;
      }

      group.count += 1;
      // Strictly later, so two occurrences sharing a timestamp - CXone stamps
      // to the minute - leave the one already found showing.
      if (message.ts > group.ts) {
        group.text = message.text;
        group.ts = message.ts;
      }
    }
  }

  for (const group of groups.values()) {
    const lang = majorityLang(tallies.get(group.key));
    if (lang) group.lang = lang;
  }

  return [...groups.values()].sort((a, b) => b.count - a.count || b.ts - a.ts);
}

/** One occurrence's language counted, when its conversation knew it. */
function tally(
  tallies: Map<string, LangTally>,
  key: string,
  lang: ChatLang | undefined,
  ts: number
): void {
  if (lang !== "en" && lang !== "se") return;
  const entry = tallies.get(key) ?? { en: 0, se: 0, latestTs: -Infinity };
  entry[lang] += 1;
  // Strictly later, for the same reason the shown text is.
  if (ts > entry.latestTs) {
    entry.latest = lang;
    entry.latestTs = ts;
  }
  tallies.set(key, entry);
}

/** The known language said most, the latest known one on a tie. */
function majorityLang(entry: LangTally | undefined): ChatLang | undefined {
  if (!entry) return undefined;
  if (entry.en > entry.se) return "en";
  if (entry.se > entry.en) return "se";
  return entry.latest;
}

/**
 * The wordings gathered into lines. Each variant joins the first cluster whose
 * founder it matches, and founds one of its own if none does - so a cluster is
 * always a set of wordings of the founder, never a set of wordings of each
 * other. Taking them in the given order is what puts the most repeated wording
 * at the head of its cluster, where the strip will read it from.
 */
function clusterVariants(variants: Variant[]): Cluster[] {
  const clusters: Cluster[] = [];

  for (const variant of variants) {
    const words = wordsOf(variant.key);
    const home = clusters.find((cluster) => alike(cluster.words, words));
    if (!home) {
      clusters.push({
        variants: [variant],
        words,
        count: variant.count,
        ts: variant.ts,
      });
      continue;
    }

    home.variants.push(variant);
    home.count += variant.count;
    home.ts = Math.max(home.ts, variant.ts);
  }

  return clusters;
}

/** Whether any wording in the cluster is a line that is already a template. */
function isSilenced(cluster: Cluster, saved: SavedLine[]): boolean {
  return cluster.variants.some((variant) => {
    const words = wordsOf(variant.key);
    return saved.some(
      (line) => line.key === variant.key || alike(line.words, words)
    );
  });
}

/**
 * The words of a normalized key, once each. Everything that is not a letter or
 * a digit goes, so that a sentence and the same sentence with a comma in it
 * are the same words - and the classes are the Unicode ones, because å, ä and
 * ö are letters, and a comparison that dropped them would read `lösa` and
 * `läsa` as the same word.
 *
 * Once each, because the arithmetic below is over sets: a line that says `vi`
 * twice is not more itself for it.
 */
function wordsOf(key: string): Set<string> {
  return new Set(
    key
      .replace(/[^\p{L}\p{N}\s]/gu, "")
      .split(/\s+/)
      .filter((word) => word !== "")
  );
}

/**
 * Whether two lines are the same line loosely worded: the share of words they
 * have in common, counted as Dice's coefficient, at or over the threshold -
 * and only when both are long enough to be worth measuring.
 */
function alike(a: Set<string>, b: Set<string>): boolean {
  if (a.size < MIN_FUZZY_WORDS || b.size < MIN_FUZZY_WORDS) return false;

  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return (2 * shared) / (a.size + b.size) >= FUZZY_THRESHOLD;
}

/**
 * Every template content already saved, keyed and worded the same way the
 * messages are. Both languages go in one list: a line is a template if it is a
 * template in either. The contents are read defensively because the mirror
 * comes out of storage, where a half-written entry can be anything at all.
 */
function savedLines(mirror: ChatTemplateMirror): SavedLine[] {
  const lines: SavedLine[] = [];
  for (const template of mirror.templates) {
    for (const content of [template?.contentSE, template?.contentEN]) {
      if (typeof content !== "string") continue;
      const key = normalizeKey(content);
      lines.push({ key, words: wordsOf(key) });
    }
  }
  return lines;
}

// Matches what the user has typed against the template corpus and returns the
// remainder to offer as ghost text.
//
// Comparison happens on a normalized copy (typographic quotes and dashes
// folded to their keyboard forms, lowercased, whitespace runs collapsed) while
// the completion is always sliced out of the segment's original text, so
// casing, spacing and typography come from the template and the user's own
// keystrokes are never rewritten - with one exception, which is the point
// of a trigger: a code typed alone offers its whole template, and accepting it
// replaces the code (`replaceLength`) instead of adding to it.

import { segmentContent } from "./segmenter";
import type { CaretWindows } from "./caret";
import type {
  ChatTemplateMirror,
  CorpusIndex,
  IndexedSegment,
  Lang,
  Match,
  MirrorTemplate,
  NextSegment,
  Segment,
  TriggerEntry,
} from "./types";

const WHITESPACE = /\s/;

/** Minimum non-whitespace characters before a sentence is completed. */
const MIN_WINDOW_CHARS = 3;

/**
 * Minimum non-whitespace characters of a trigger. Codes are short on purpose,
 * but a single character stands in the way of ordinary typing. Enforced when
 * indexing and again when querying, so no stored corpus can lower it.
 */
const MIN_TRIGGER_CHARS = 2;

/**
 * Scan order within a template - SE outranks EN. The fallback only: a chat
 * whose language is known has it settle a tie first (see `match`).
 */
const LANGUAGES: readonly Lang[] = ["SE", "EN"];

export function buildIndex(mirror: ChatTemplateMirror): CorpusIndex {
  const segments: IndexedSegment[] = [];
  const triggers: TriggerEntry[] = [];
  // Both lists are pushed in ranking order: template order, then SE before EN,
  // then sentence order - so an earlier hit already outranks a later one.
  mirror.templates.forEach((template, templateIndex) => {
    for (const language of LANGUAGES) {
      const raw = language === "SE" ? template.contentSE : template.contentEN;
      if (!raw || !raw.trim()) continue;
      // Composed here, once, so every offset the index keeps - anchors, the
      // normalized maps, the remainder - lives in NFC space and a completion
      // sliced from it can never begin with a stray combining mark. A template
      // pasted with a decomposed å would otherwise never meet the composed å a
      // keyboard types. Inserting composed text is harmless; it renders the same.
      const content = raw.normalize("NFC");
      const completeWhole = template.completeWhole === true;
      let lastSegmentIndex = -1;
      for (const segment of segmentContent(content, {
        templateId: template.id,
        language,
        templateIndex,
      })) {
        segments.push(indexSegment(segment, completeWhole));
        lastSegmentIndex = segment.segmentIndex;
      }
      // A language that yielded no segment has nothing to offer, so its codes
      // are left out rather than pointing at content the corpus does not hold.
      if (lastSegmentIndex < 0) continue;
      for (const trigger of triggerList(template, language)) {
        const norm = normalize(trigger.trim().normalize("NFC")).norm;
        if (nonSpaceLength(norm) < MIN_TRIGGER_CHARS) continue;
        triggers.push({
          norm,
          templateId: template.id,
          language,
          templateIndex,
          content,
          lastSegmentIndex,
        });
      }
    }
  });
  return { segments, triggers };
}

/**
 * The best thing to offer at a caret, or null.
 *
 * Four tiers, in order: a trigger typed alone in the strict window, the same in
 * the soft window, the sentence scan over the strict window, and that scan over
 * the soft window. Triggers come first because a code that collides with a
 * sentence start is otherwise unreachable, while the collision itself lasts one
 * keystroke. Sentences keep every v1 result exactly, because the strict scan
 * still runs before anything is asked of the shorter window.
 *
 * `preferLang` is the language of the conversation on screen, when the page
 * says. It only settles ties inside a tier - the same code in both languages,
 * or the same opening in both - and never lifts a hit over a tier or over a
 * better-ranked hit. Left out, nothing is preferred and SE outranks EN through
 * the index's order, exactly as before the chat's language was known.
 */
export function match(
  index: CorpusIndex,
  windows: CaretWindows,
  preferLang?: Lang
): Match | null {
  // Identical windows are the ordinary case - no comma, emoticon or emoji on
  // the line - and scanning the same text twice can only give the same answer.
  const layered = windows.soft !== windows.strict;
  return (
    matchTrigger(index, windows.strict, preferLang) ??
    (layered ? matchTrigger(index, windows.soft, preferLang) : null) ??
    matchSentence(index, windows.strict, preferLang) ??
    (layered ? matchSentence(index, windows.soft, preferLang) : null)
  );
}

export function nextSegment(
  index: CorpusIndex,
  templateId: string,
  language: Lang,
  segmentIndex: number
): NextSegment | null {
  const next = index.segments.find(
    (segment) =>
      segment.templateId === templateId &&
      segment.language === language &&
      segment.segmentIndex === segmentIndex + 1
  );
  if (!next) return null;
  // A flagged template hands back everything that is left, in one piece. The
  // separator in front of it stays out of the text either way - the caller
  // draws it differently from the sentence itself.
  const rest = next.completeWhole
    ? remainderAfter(index, next)
    : { text: "", lastSegmentIndex: next.segmentIndex };
  return {
    text: next.text + rest.text,
    separator: next.separator,
    segmentIndex: rest.lastSegmentIndex,
  };
}

/**
 * A code typed alone in `window`, or null. Exact equality, never a prefix.
 *
 * Nothing stops two entries from sharing a code - a template's SE and EN codes
 * are written in two separate fields, and a colleague's public template can
 * reuse one - so among equal codes the one in `preferLang` wins, and the first
 * in ranking order otherwise. Left to the index's order alone, an English code
 * that shares its spelling with a Swedish one could never be reached.
 */
function matchTrigger(
  index: CorpusIndex,
  window: string,
  preferLang: Lang | undefined
): Match | null {
  const typed = window.replace(/^\s+/, "");
  // Compared composed, like the stored triggers, but `typed` itself stays raw:
  // replaceLength counts what really sits in the composer.
  const composed = typed.normalize("NFC");
  // Also the query-time half of the minimum: whatever a stored corpus carries,
  // a window this short never fires.
  if (nonSpaceLength(composed) < MIN_TRIGGER_CHARS) return null;
  const needle = normalize(composed).norm;

  let chosen: TriggerEntry | null = null;
  for (const trigger of index.triggers) {
    if (trigger.norm !== needle) continue;
    chosen ??= trigger;
    // With no preference the first equal code is already the answer.
    if (preferLang === undefined || trigger.language === preferLang) {
      chosen = trigger;
      break;
    }
  }
  if (chosen === null) return null;
  return {
    completion: chosen.content,
    templateId: chosen.templateId,
    language: chosen.language,
    // The template's last segment: a trigger inserts all of it at once, so
    // there is nothing left for the controller to chain afterwards.
    segmentIndex: chosen.lastSegmentIndex,
    kind: "trigger",
    // Raw characters, so accept replaces exactly what was typed - and only
    // inside the window that matched, never across a soft boundary.
    replaceLength: typed.length,
  };
}

/**
 * The v1 sentence scan over one window.
 *
 * A sentence-start hit that has nothing at all to offer - the window already
 * covers its sentence, and no sentence follows it in its template - does not
 * end the scan. A shorter template whose one sentence opens a longer one would
 * otherwise shadow the longer one whenever it ranks first, and the agent would
 * get no ghost where the other order gives one. A later start hit with
 * something to offer takes over; when there is none, the first dead end is
 * still the answer, so the empty-completion signal survives as before.
 *
 * The chat's language (`preferLang`) ranks right below both of those: a
 * sentence start still beats a mid-sentence hit, and a start with something to
 * offer still beats a dead end, whatever their languages. Only between hits of
 * the same rank does the preferred language go first, ahead of the index's
 * order. That is what keeps a Swedish field holding a copy of the English
 * opening - or two real translations that happen to open alike - from
 * answering an English chat.
 */
function matchSentence(
  index: CorpusIndex,
  window: string,
  preferLang: Lang | undefined
): Match | null {
  // Composed to match the index. Only the needle is read from it, so unlike a
  // trigger nothing here depends on the raw window's length.
  const typed = window.replace(/^\s+/, "").normalize("NFC");
  if (nonSpaceLength(typed) < MIN_WINDOW_CHARS) return null;
  const needle = normalize(typed).norm;

  type Hit = { segment: IndexedSegment; anchor: number; atStart: boolean };
  let best: Hit | null = null;
  let deadEnd: Hit | null = null;

  // Always true with no preference, which leaves every comparison below exactly
  // what it was before there was one.
  const preferred = (hit: Hit): boolean =>
    preferLang === undefined || hit.segment.language === preferLang;
  /** Same rank, and only `hit` is in the chat's language. */
  const winsOnLanguage = (hit: Hit, than: Hit): boolean =>
    hit.atStart === than.atStart && preferred(hit) && !preferred(than);

  for (let i = 0; i < index.segments.length; i++) {
    const segment = index.segments[i];
    const found = firstAnchorHit(segment, needle);
    if (found === -1) continue;
    const atStart = segment.anchors[found] === 0;
    const anchor = segment.anchorNorms[found];
    const hit: Hit = { segment, anchor, atStart };
    if (atStart && isDeadEnd(index, i, anchor + needle.length)) {
      // Set aside rather than ending the scan. It still outranks every
      // mid-sentence hit, exactly as it did when it did end the scan.
      if (deadEnd === null || winsOnLanguage(hit, deadEnd)) deadEnd = hit;
      continue;
    }
    // A sentence-start hit outranks a mid-sentence one anywhere in the corpus;
    // between two of the same rank the chat's language goes first, and every
    // other tie is settled by the index's ranking order.
    if (
      best === null ||
      (atStart && !best.atStart) ||
      winsOnLanguage(hit, best)
    ) {
      best = hit;
    }
    // Nothing later can outrank a start in the preferred language.
    if (best.atStart && preferred(best)) break;
  }

  const chosen = best?.atStart ? best : deadEnd ?? best;
  if (chosen === null) return null;
  const { segment } = chosen;
  // Where the typed text ends in normalized coordinates, mapped back to the
  // original text - empty when the window already reached the segment's end.
  const end = segment.normToOrig[chosen.anchor + needle.length];
  const completion = segment.text.slice(end);
  // A flagged template runs on past this sentence to the end of the template.
  // Nothing is added on the last segment, so the empty completion that says
  // "this sentence was typed out in full" survives there unchanged.
  const rest = segment.completeWhole
    ? remainderAfter(index, segment)
    : { text: "", lastSegmentIndex: segment.segmentIndex };
  return {
    completion: completion + rest.text,
    templateId: segment.templateId,
    language: segment.language,
    segmentIndex: rest.lastSegmentIndex,
    kind: "continuation",
    replaceLength: 0,
  };
}

/**
 * Every segment after `after` in the same template and language, joined with
 * the separator each one really carries, plus the index the run ends on. Empty
 * text and `after`'s own index when it is the last segment.
 *
 * One template's segments sit contiguously in the index, so once collecting has
 * started the first segment that does not belong ends the run. Scanning on
 * would be harmless for a well-formed corpus and wrong for one where two
 * templates share an id - it would splice the second one's sentences onto the
 * first one's, and hand a customer a message built from two templates.
 */
function remainderAfter(
  index: CorpusIndex,
  after: { templateId: string; language: Lang; segmentIndex: number }
): { text: string; lastSegmentIndex: number } {
  let text = "";
  let lastSegmentIndex = after.segmentIndex;
  let started = false;
  for (const segment of index.segments) {
    if (
      segment.templateId !== after.templateId ||
      segment.language !== after.language ||
      segment.segmentIndex <= after.segmentIndex
    ) {
      if (started) break;
      continue;
    }
    text += segment.separator + segment.text;
    lastSegmentIndex = segment.segmentIndex;
    started = true;
  }
  return { text, lastSegmentIndex };
}

/**
 * The triggers a template declares for one language. Nothing here trusts the
 * declared type: the mirror crosses a storage boundary, and `staticProvider`
 * hands its corpus straight to this module without passing the reader's guard.
 */
function triggerList(template: MirrorTemplate, language: Lang): string[] {
  const list = language === "SE" ? template.triggersSE : template.triggersEN;
  if (!Array.isArray(list)) return [];
  return list.filter((trigger) => typeof trigger === "string");
}

/**
 * True when a hit on `index.segments[position]` whose typed text ends at
 * normalized offset `end` leaves the controller nothing to show: no
 * completion, and no following sentence to chain to (a completeWhole remainder
 * needs one too). One template's run sits contiguously in the index, so the
 * neighbour is the only place its next sentence can be - the same reading
 * remainderAfter relies on.
 */
function isDeadEnd(index: CorpusIndex, position: number, end: number): boolean {
  const segment = index.segments[position];
  if (segment.normToOrig[end] < segment.text.length) return false;
  const after = index.segments[position + 1];
  return !(
    after &&
    after.templateId === segment.templateId &&
    after.language === segment.language &&
    after.segmentIndex === segment.segmentIndex + 1
  );
}

/** Length in characters that are not whitespace - what the minimums count. */
function nonSpaceLength(text: string): number {
  return text.replace(/\s/g, "").length;
}

/**
 * Index of the first anchor whose normalized suffix starts with `needle`, or
 * -1. Anchors run left to right, so the first hit is also the best one within
 * the segment.
 */
function firstAnchorHit(segment: IndexedSegment, needle: string): number {
  for (let i = 0; i < segment.anchorNorms.length; i++) {
    if (segment.norm.startsWith(needle, segment.anchorNorms[i])) return i;
  }
  return -1;
}

function indexSegment(segment: Segment, completeWhole: boolean): IndexedSegment {
  const { norm, normToOrig, origToNorm } = normalize(segment.text);
  return {
    ...segment,
    completeWhole,
    norm,
    normToOrig,
    anchorNorms: segment.anchors.map((anchor) => origToNorm[anchor]),
  };
}

/**
 * Typographic characters that stand for a key on the keyboard. CXone and
 * pasted text carry the curly forms, the agent types the straight ones, and an
 * English contraction puts an apostrophe within the first few characters of a
 * sentence - so without this a template reading "I’ll" could never be
 * reached by typing "I'll", nor the reverse. Every entry maps one unit to one
 * unit, which keeps both offset maps exact.
 *
 * The ellipsis is left out on purpose. Folding "…" to "..." would make the
 * two spellings equal here while the segmenter and the caret windows still end
 * a sentence on "." and never on "…", so the typed side and the template
 * would disagree about where a sentence breaks.
 */
const TYPOGRAPHIC_FOLD: Readonly<Record<string, string>> = {
  "\u2019": "'", // right single quotation mark, the usual curly apostrophe
  "\u2018": "'", // left single quotation mark
  "\u02BC": "'", // modifier letter apostrophe
  "\u00B4": "'", // acute accent, a common stand-in for the apostrophe
  "\u201C": '"', // left double quotation mark
  "\u201D": '"', // right double quotation mark
  "\u201E": '"', // double low-9 quotation mark
  "\u2013": "-", // en dash
  "\u2014": "-", // em dash
  // Already whitespace to \s. Listed so collapsing it with its neighbours does
  // not hinge on which whitespace class WHITESPACE happens to use.
  "\u00A0": " ",
};

const fold = (char: string): string => TYPOGRAPHIC_FOLD[char] ?? char;

/**
 * Folds typography, lowercases and collapses whitespace runs, keeping offset
 * maps in both directions so a match on the normalized string can be sliced
 * out of the original one. Expects composed (NFC) text - the callers compose
 * before they get here.
 */
function normalize(text: string): {
  norm: string;
  normToOrig: number[];
  origToNorm: number[];
} {
  let norm = "";
  const normToOrig: number[] = [];
  const origToNorm: number[] = [];

  for (let i = 0; i < text.length; i++) {
    // Folded before lowercasing, one unit for one unit.
    const char = fold(text[i]);
    if (WHITESPACE.test(char)) {
      if (i > 0 && WHITESPACE.test(fold(text[i - 1]))) {
        // Collapsed into the space already emitted for this run.
        origToNorm[i] = norm.length - 1;
        continue;
      }
      origToNorm[i] = norm.length;
      normToOrig.push(i);
      norm += " ";
      continue;
    }
    // Lowercasing can widen a character, so map every emitted unit back.
    const lower = char.toLowerCase();
    origToNorm[i] = norm.length;
    for (let n = 0; n < lower.length; n++) normToOrig.push(i);
    norm += lower;
  }

  // Past-the-end entries: a window covering the whole text slices to "".
  normToOrig.push(text.length);
  origToNorm[text.length] = norm.length;
  return { norm, normToOrig, origToNorm };
}

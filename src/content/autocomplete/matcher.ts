// Matches what the user has typed against the template corpus and returns the
// remainder to offer as ghost text.
//
// Comparison happens on a normalized copy (lowercased, whitespace runs
// collapsed) while the completion is always sliced out of the segment's
// original text, so casing and spacing come from the template and the user's
// own keystrokes are never rewritten - with one exception, which is the point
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

/** Scan order within a template - SE outranks EN. */
const LANGUAGES: readonly Lang[] = ["SE", "EN"];

export function buildIndex(mirror: ChatTemplateMirror): CorpusIndex {
  const segments: IndexedSegment[] = [];
  const triggers: TriggerEntry[] = [];
  // Both lists are pushed in ranking order: template order, then SE before EN,
  // then sentence order - so an earlier hit already outranks a later one.
  mirror.templates.forEach((template, templateIndex) => {
    for (const language of LANGUAGES) {
      const content =
        language === "SE" ? template.contentSE : template.contentEN;
      if (!content || !content.trim()) continue;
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
        const norm = normalize(trigger.trim()).norm;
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
 */
export function match(index: CorpusIndex, windows: CaretWindows): Match | null {
  // Identical windows are the ordinary case - no comma, emoticon or emoji on
  // the line - and scanning the same text twice can only give the same answer.
  const layered = windows.soft !== windows.strict;
  return (
    matchTrigger(index, windows.strict) ??
    (layered ? matchTrigger(index, windows.soft) : null) ??
    matchSentence(index, windows.strict) ??
    (layered ? matchSentence(index, windows.soft) : null)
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

/** A code typed alone in `window`, or null. Exact equality, never a prefix. */
function matchTrigger(index: CorpusIndex, window: string): Match | null {
  const typed = window.replace(/^\s+/, "");
  // Also the query-time half of the minimum: whatever a stored corpus carries,
  // a window this short never fires.
  if (nonSpaceLength(typed) < MIN_TRIGGER_CHARS) return null;
  const needle = normalize(typed).norm;

  for (const trigger of index.triggers) {
    if (trigger.norm !== needle) continue;
    return {
      completion: trigger.content,
      templateId: trigger.templateId,
      language: trigger.language,
      // The template's last segment: a trigger inserts all of it at once, so
      // there is nothing left for the controller to chain afterwards.
      segmentIndex: trigger.lastSegmentIndex,
      kind: "trigger",
      // Raw characters, so accept replaces exactly what was typed - and only
      // inside the window that matched, never across a soft boundary.
      replaceLength: typed.length,
    };
  }
  return null;
}

/** The v1 sentence scan over one window. */
function matchSentence(index: CorpusIndex, window: string): Match | null {
  const typed = window.replace(/^\s+/, "");
  if (nonSpaceLength(typed) < MIN_WINDOW_CHARS) return null;
  const needle = normalize(typed).norm;

  let best: { segment: IndexedSegment; anchor: number; atStart: boolean } | null =
    null;

  for (const segment of index.segments) {
    const hit = firstAnchorHit(segment, needle);
    if (hit === -1) continue;
    const atStart = segment.anchors[hit] === 0;
    // A sentence-start hit outranks a mid-sentence one anywhere in the corpus;
    // every other tie is settled by the index's ranking order.
    if (best === null || (atStart && !best.atStart)) {
      best = { segment, anchor: segment.anchorNorms[hit], atStart };
    }
    if (best.atStart) break;
  }

  if (best === null) return null;
  const { segment } = best;
  // Where the typed text ends in normalized coordinates, mapped back to the
  // original text - empty when the window already reached the segment's end.
  const end = segment.normToOrig[best.anchor + needle.length];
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
 * Lowercases and collapses whitespace runs, keeping offset maps in both
 * directions so a match on the normalized string can be sliced out of the
 * original one.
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
    const char = text[i];
    if (WHITESPACE.test(char)) {
      if (i > 0 && WHITESPACE.test(text[i - 1])) {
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

// Matches what the user has typed against the template corpus and returns the
// remainder to offer as ghost text.
//
// Comparison happens on a normalized copy (lowercased, whitespace runs
// collapsed) while the completion is always sliced out of the segment's
// original text, so casing and spacing come from the template and the user's
// own keystrokes are never rewritten.

import { segmentContent } from "./segmenter";
import type {
  ChatTemplateMirror,
  CorpusIndex,
  IndexedSegment,
  Lang,
  Match,
  NextSegment,
  Segment,
} from "./types";

const WHITESPACE = /\s/;

/** Minimum non-whitespace characters before anything is suggested. */
const MIN_WINDOW_CHARS = 3;

/** Scan order within a template - SE outranks EN. */
const LANGUAGES: readonly Lang[] = ["SE", "EN"];

export function buildIndex(mirror: ChatTemplateMirror): CorpusIndex {
  const segments: IndexedSegment[] = [];
  // Segments are pushed in ranking order: template order, then SE before EN,
  // then sentence order - so an earlier hit already outranks a later one.
  mirror.templates.forEach((template, templateIndex) => {
    for (const language of LANGUAGES) {
      const content =
        language === "SE" ? template.contentSE : template.contentEN;
      if (!content || !content.trim()) continue;
      for (const segment of segmentContent(content, {
        templateId: template.id,
        language,
        templateIndex,
      })) {
        segments.push(indexSegment(segment));
      }
    }
  });
  return { segments };
}

export function match(index: CorpusIndex, window: string): Match | null {
  const typed = window.replace(/^\s+/, "");
  if (typed.replace(/\s/g, "").length < MIN_WINDOW_CHARS) return null;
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
  return {
    completion: segment.text.slice(end),
    templateId: segment.templateId,
    language: segment.language,
    segmentIndex: segment.segmentIndex,
  };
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
  return {
    text: next.text,
    separator: next.separator,
    segmentIndex: next.segmentIndex,
  };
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

function indexSegment(segment: Segment): IndexedSegment {
  const { norm, normToOrig, origToNorm } = normalize(segment.text);
  return {
    ...segment,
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

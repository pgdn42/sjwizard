// Shared types for the chat autocomplete.
//
// This module is the source of truth for the storage mirror shape: the side
// panel writes `ChatTemplateMirror` to chrome.storage.local, the content script
// reads it. It must stay dependency-free so panel code can `import type` from
// it without pulling anything into a content-script bundle.

export interface MirrorTemplate {
  id: string;
  labelSE: string;
  contentSE: string;
  labelEN: string;
  contentEN: string;
  /** Tab offers the whole remaining template at once instead of one sentence. */
  completeWhole: boolean;
  /** Short codes that offer this template's Swedish content when typed alone. */
  triggersSE: string[];
  /** The same, for the English content. */
  triggersEN: string[];
}

export interface ChatTemplateMirror {
  /** ISO timestamp of the panel's last write. */
  updatedAt: string;
  /** Panel display order - the order carries ranking priority. */
  templates: MirrorTemplate[];
}

export type Lang = "SE" | "EN";

/** How a segment attaches to the segment before it. */
export type Separator = " " | "\n";

/** One sentence of one template, in one language. */
export interface Segment {
  /** Trimmed sentence text; original casing and inner spacing preserved. */
  text: string;
  templateId: string;
  language: Lang;
  /** Index of the template in the mirror (panel display order). */
  templateIndex: number;
  /** Running index of this segment within (template, language). */
  segmentIndex: number;
  /** Separator from the previous segment. Meaningless on the first segment. */
  separator: Separator;
  /** Word-start offsets into `text`: 0, plus every letter preceded by whitespace. */
  anchors: number[];
}

/** A segment plus the normalized form the matcher compares against. */
export interface IndexedSegment extends Segment {
  /** Its template's flag, copied here so a hit can read it without a lookup. */
  completeWhole: boolean;
  /** `text` lowercased, with every whitespace run collapsed to one space. */
  norm: string;
  /**
   * `normToOrig[i]` is the index in `text` where normalized character `i`
   * starts; the final entry is `text.length`. Slicing the completion through
   * this map is what preserves the template's original casing and spacing.
   */
  normToOrig: number[];
  /** Offset of each entry of `anchors`, in normalized coordinates. */
  anchorNorms: number[];
}

/** One trigger keyword, ready to be compared against a match window. */
export interface TriggerEntry {
  /** The trigger lowercased, trimmed, and with whitespace runs collapsed. */
  norm: string;
  templateId: string;
  language: Lang;
  /** Index of the template in the mirror - the tie-breaker within the tier. */
  templateIndex: number;
  /** The whole template content for `language`: what this trigger offers. */
  content: string;
  /** Last segment index of (template, language), so nothing chains after it. */
  lastSegmentIndex: number;
}

export interface CorpusIndex {
  segments: IndexedSegment[];
  /** In ranking order: template order, then SE before EN. */
  triggers: TriggerEntry[];
}

/**
 * What a match does to the text in the composer. A continuation is appended at
 * the caret; a trigger replaces the code the agent typed to summon it.
 */
export type MatchKind = "continuation" | "trigger";

export interface Match {
  /** The untyped remainder, sliced from the segment's original text. */
  completion: string;
  templateId: string;
  language: Lang;
  segmentIndex: number;
  kind: MatchKind;
  /**
   * Characters immediately before the caret that accepting has to replace -
   * the matched window's own length, leading whitespace excluded. Always 0 for
   * a continuation, which only ever adds text.
   */
  replaceLength: number;
}

export interface NextSegment {
  text: string;
  separator: Separator;
  segmentIndex: number;
}

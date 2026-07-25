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

export interface CorpusIndex {
  segments: IndexedSegment[];
}

export interface Match {
  /** The untyped remainder, sliced from the segment's original text. */
  completion: string;
  templateId: string;
  language: Lang;
  segmentIndex: number;
}

export interface NextSegment {
  text: string;
  separator: Separator;
  segmentIndex: number;
}

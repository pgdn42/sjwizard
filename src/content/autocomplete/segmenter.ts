// Splits template content into the sentence segments the matcher scans.
//
// A template is split on newlines first, then each line is split into
// sentences. Every segment remembers how it attaches to the segment before it
// (space or newline), so the controller can chain segment after segment when
// the user keeps accepting completions.

import type { Lang, Segment, Separator } from "./types";

const WHITESPACE = /\s/;

/** Sentence terminators, kept with the sentence they end. */
const SENTENCE_END = /([.!?]+)(?=\s|$)/;

export function segmentContent(
  content: string,
  meta: { templateId: string; language: Lang; templateIndex: number }
): Segment[] {
  const segments: Segment[] = [];
  // The first segment starts a line; its separator is never read by callers.
  let separator: Separator = "\n";

  for (const line of content.split("\n")) {
    for (const text of splitSentences(line)) {
      segments.push({
        text,
        templateId: meta.templateId,
        language: meta.language,
        templateIndex: meta.templateIndex,
        segmentIndex: segments.length,
        separator,
        anchors: wordStarts(text),
      });
      // Further sentences on this line chain with a space.
      separator = " ";
    }
    // Anything after this line chains with a newline. Empty lines only repeat
    // this assignment, which is how consecutive blank lines collapse into one.
    separator = "\n";
  }

  return segments;
}

/** One line -> its trimmed, non-empty sentences, terminators attached. */
function splitSentences(line: string): string[] {
  // Splitting on a capturing group keeps the terminators in the result, as
  // [text, terminator, text, terminator, ..., text].
  const parts = line.split(SENTENCE_END);
  const sentences: string[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const sentence = (parts[i] + (parts[i + 1] ?? "")).trim();
    if (sentence) sentences.push(sentence);
  }
  return sentences;
}

/**
 * Offsets a completion may start from: index 0 and every non-whitespace
 * character preceded by whitespace. Boundaries are whitespace-based on
 * purpose - \b and \w treat åäö as non-letters.
 */
function wordStarts(text: string): number[] {
  const anchors: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (WHITESPACE.test(text[i])) continue;
    if (i === 0 || WHITESPACE.test(text[i - 1])) anchors.push(i);
  }
  return anchors;
}

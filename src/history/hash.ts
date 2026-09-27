// A one-way stand-in for a line of chat text, for the places the page has to
// remember a line without keeping it.
//
// Captured text is local-only and short-lived by design: the history expires
// with the shift. What the page remembers for longer - which suggestions have
// already been turned into templates - must not quietly become a second,
// longer-lived copy of the transcript. So it keeps this instead: 32 bits of
// FNV-1a, which is enough to tell a few hundred lines apart and nothing like
// enough to read one back.
//
// Written here rather than shared with the capture's own hash on purpose: that
// one lives in a content-script bundle, and a value import across that line is
// how page code ends up in a content script.

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/**
 * FNV-1a over the string's UTF-16 code units, as eight hex digits. Callers
 * hand it a normalized key, so the same line always hashes the same way.
 */
export function fnv1a(text: string): string {
  let hash = FNV_OFFSET;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, FNV_PRIME);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

// The one hash the capture uses: for a message's id, and for the synthetic key
// a conversation gets filed under before its contact number can be read.
//
// FNV-1a, 32 bits, because those ids are compared far more often than they are
// made and this is a few instructions per character with no dependency and no
// async - crypto.subtle would be neither. It is not a hash to keep a secret
// with, and nothing here asks it to be: a collision costs one dropped duplicate
// in a transcript, which is what makes 32 bits enough.
//
// The exact bytes matter. An id that hashes differently after a refactor makes
// every message in storage look new, so the constants below are the published
// ones and `hash.test.ts` holds this to the standard vectors.

/** FNV-1a 32-bit offset basis. */
const OFFSET_BASIS = 0x811c9dc5;

/** FNV-1a 32-bit prime. */
const PRIME = 0x01000193;

/**
 * Hashes a string to an unpadded base-36 digest, deterministically.
 *
 * Iterated over UTF-16 code units rather than code points: a surrogate pair
 * hashes as its two halves, which costs nothing and keeps the loop free of a
 * string iterator. `Math.imul` is what makes the multiply wrap at 32 bits like
 * the specification says instead of drifting off into floating point.
 */
export function hash(value: string): string {
  let digest = OFFSET_BASIS;
  for (let i = 0; i < value.length; i += 1) {
    digest ^= value.charCodeAt(i);
    digest = Math.imul(digest, PRIME);
  }
  return (digest >>> 0).toString(36);
}

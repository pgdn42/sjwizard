import { describe, expect, it } from "vitest";
import { hash } from "./hash";

// FNV-1a is fixed by its own specification, so the vectors below are the
// published ones rather than whatever this implementation happens to produce.
// They are what makes rewriting the loop later provably the same hash - and a
// message id that changed would silently re-store every message in the store.

describe("hash", () => {
  it("hashes the published FNV-1a vectors", () => {
    // The 32-bit offset basis, 0x811c9dc5, and 0xe40c292c - in base 36.
    expect(hash("")).toBe("ztntfp");
    expect(hash("a")).toBe("1r9wi7g");
  });

  it("gives one string the same hash every time", () => {
    const line = "709359278306 07/26/26 8:44 AM Can I speak to a person?";
    expect(hash(line)).toBe(hash(line));
  });

  it("tells apart strings a message id has to tell apart", () => {
    const ids = [
      hash("Hej"),
      hash("Hej!"),
      hash("hej"),
      hash("Hej "),
      hash("Förseningsersättning"),
      hash("Forseningsersattning"),
    ];
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("hashes text outside ASCII without mangling it", () => {
    // Code unit by code unit, so a surrogate pair hashes rather than throws.
    expect(hash("Tack så mycket! 🚄")).toMatch(/^[0-9a-z]+$/);
    expect(hash("Tack så mycket! 🚄")).not.toBe(hash("Tack sa mycket! 🚄"));
  });

  it("returns base 36 with nothing padding it", () => {
    for (const value of ["", "a", "Hej!", "07/26/26 8:44 AM"]) {
      expect(hash(value)).toMatch(/^[0-9a-z]+$/);
    }
  });
});

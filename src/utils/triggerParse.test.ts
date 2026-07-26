import { describe, expect, it } from "vitest";
import { parseTriggers } from "./triggerParse";

describe("parseTriggers", () => {
  it("splits on commas and trims and lowercases each entry", () => {
    expect(parseTriggers(" Bok , BokNr ")).toEqual(["bok", "boknr"]);
  });

  it("drops empties and entries under two non-whitespace characters", () => {
    expect(parseTriggers("bok, , b, ,  , ok")).toEqual(["bok", "ok"]);
  });

  it("dedupes case-insensitively and keeps first-seen order", () => {
    expect(parseTriggers("bok, BOK, avbok, Bok")).toEqual(["bok", "avbok"]);
  });

  it("reads an empty or blank field as no triggers", () => {
    expect(parseTriggers("")).toEqual([]);
    expect(parseTriggers("   ,  ")).toEqual([]);
  });

  it("keeps a multi-word trigger, whose inner spacing the matcher collapses", () => {
    expect(parseTriggers("ny bok")).toEqual(["ny bok"]);
  });

  it("counts non-whitespace characters, so two letters across a space stay", () => {
    expect(parseTriggers("a b")).toEqual(["a b"]);
  });

  it("composes decomposed entries to NFC", () => {
    // "a" + combining ring above: two code units in, one glyph out, and the
    // same string the matcher builds from a composed å typed at the caret.
    expect(parseTriggers("a\u030Aka")).toEqual(["\u00E5ka"]);
    // Same trigger written both ways is one entry, not two.
    expect(parseTriggers("a\u030Aka, åka")).toEqual(["\u00E5ka"]);
  });

  it("drops a bare decomposed å, which is one character once composed", () => {
    expect(parseTriggers("a\u030A")).toEqual([]);
  });

  it("keeps åäö entries", () => {
    expect(parseTriggers("åka, älg, öl")).toEqual(["åka", "älg", "öl"]);
  });
});

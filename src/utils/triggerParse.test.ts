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
});

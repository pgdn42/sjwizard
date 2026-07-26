import { describe, expect, it } from "vitest";
import { spanStart, spliceValue } from "./insert";

// Only the arithmetic half of insert.ts is covered here. The two DOM halves -
// the native value setter for inputs, and the backwards Range the
// contenteditable path hands to Lexical - need a real editor and are verified
// in the browser harness instead; what that Range is built from is `spanStart`,
// which is pure and is covered below.
describe("spliceValue", () => {
  it("inserts at the caret when nothing is replaced", () => {
    expect(spliceValue("Hej ", 4, 4, "världen", 0)).toEqual({
      value: "Hej världen",
      caret: 11,
    });
  });

  it("replaces the selection when nothing is replaced in front of it", () => {
    expect(spliceValue("Hej Anna!", 4, 8, "Erik", 0)).toEqual({
      value: "Hej Erik!",
      caret: 8,
    });
  });

  it("replaces the characters typed in front of the caret", () => {
    expect(spliceValue("Hej! /gr", 8, 8, "God morgon", 3)).toEqual({
      value: "Hej! God morgon",
      caret: 15,
    });
  });

  it("keeps the text after the caret", () => {
    expect(spliceValue("Hej! /gr Tack!", 8, 8, "God morgon", 3)).toEqual({
      value: "Hej! God morgon Tack!",
      caret: 15,
    });
  });

  it("clamps the replace start to the start of the field", () => {
    expect(spliceValue("/gr", 3, 3, "God morgon", 10)).toEqual({
      value: "God morgon",
      caret: 10,
    });
  });

  it("drops the selection together with the characters in front of it", () => {
    expect(spliceValue("Hej /gr världen", 8, 15, "God morgon", 4)).toEqual({
      value: "Hej God morgon",
      caret: 14,
    });
  });

  it("lands the caret where the inserted text ends, even when it is empty", () => {
    expect(spliceValue("Hej /gr", 7, 7, "", 3)).toEqual({
      value: "Hej ",
      caret: 4,
    });
  });
});

// Plain objects stand in for the text runs: the walk only ever reads `length`,
// so the arithmetic that decides where a replace begins needs no DOM.
describe("spanStart", () => {
  const runs = (...lengths: number[]) => lengths.map((length) => ({ length }));

  it("counts back from the end of a single run", () => {
    expect(spanStart(runs(10), 4)).toEqual({ index: 0, offset: 6 });
  });

  it("starts a span that lands in the middle of an earlier run", () => {
    // 3 characters: 2 from the last run, 1 off the end of the first.
    expect(spanStart(runs(5, 2), 3)).toEqual({ index: 0, offset: 4 });
  });

  it("starts at a node boundary when the span fits a run exactly", () => {
    expect(spanStart(runs(3, 4), 4)).toEqual({ index: 1, offset: 0 });
  });

  it("covers every run when the count is all the characters there are", () => {
    expect(spanStart(runs(2, 3), 5)).toEqual({ index: 0, offset: 0 });
  });

  it("steps over a zero-length run in the middle", () => {
    // The empty run contributes nothing, so the span reaches back into the
    // first one and must not anchor on the node that holds no characters.
    expect(spanStart(runs(3, 0, 2), 3)).toEqual({ index: 0, offset: 2 });
  });

  it("refuses when the runs hold fewer characters than the count", () => {
    expect(spanStart(runs(2, 3), 6)).toBeNull();
    expect(spanStart(runs(1), 2)).toBeNull();
  });

  it("refuses when there are no runs at all", () => {
    expect(spanStart(runs(), 1)).toBeNull();
  });
});

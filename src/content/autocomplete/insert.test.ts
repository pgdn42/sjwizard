import { describe, expect, it } from "vitest";
import { spliceValue } from "./insert";

// Only the arithmetic half of insert.ts is covered here. The two DOM halves -
// the native value setter for inputs, and the backwards Range the
// contenteditable path hands to Lexical - need a real editor and are verified
// in the browser harness instead.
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

import { describe, expect, it } from "vitest";
import { matchWindow } from "./caret";

// Only the pure half of caret.ts is covered here - the geometry needs a real
// layout engine and is verified in the browser harness instead.
describe("matchWindow", () => {
  it("returns everything when there is no boundary", () => {
    expect(matchWindow("Kan du skicka")).toBe("Kan du skicka");
  });

  it("starts after the last newline", () => {
    expect(matchWindow("Hej!\nKan du skicka")).toBe("Kan du skicka");
  });

  it("starts after a finished sentence", () => {
    expect(matchWindow("Hej. Kan du")).toBe(" Kan du");
  });

  it("keeps the last of several sentences", () => {
    expect(matchWindow("Hej! Tack. Kan du")).toBe(" Kan du");
  });

  it("ignores a terminator that no whitespace follows", () => {
    expect(matchWindow("Avgång 12.30 från")).toBe("Avgång 12.30 från");
    expect(matchWindow("Se sj.se för")).toBe("Se sj.se för");
  });

  it("handles repeated terminators", () => {
    expect(matchWindow("Vad?! Kan du")).toBe(" Kan du");
  });

  it("keeps trailing whitespace the user typed", () => {
    expect(matchWindow("Kan du ")).toBe("Kan du ");
  });

  it("empties out right after a sentence ends", () => {
    expect(matchWindow("Tack! ")).toBe(" ");
  });

  it("is empty at the start of a field", () => {
    expect(matchWindow("")).toBe("");
  });
});

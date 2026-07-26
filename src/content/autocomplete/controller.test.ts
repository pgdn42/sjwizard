import { describe, expect, it } from "vitest";
import { displayify } from "./controller";

// The controller itself is DOM-bound and is exercised in the browser harness.
// Only the pure text helper is covered here: it decides what a multi-sentence
// suggestion looks like in a one-line overlay, and getting it wrong is silent -
// the ghost would draw a real line break inside a `white-space: pre` box.
describe("displayify", () => {
  it("leaves a single-line completion untouched", () => {
    expect(displayify("icka ditt bokningsnummer?")).toBe(
      "icka ditt bokningsnummer?"
    );
    expect(displayify("")).toBe("");
  });

  it("draws every newline as the glyph, not just the first", () => {
    expect(displayify("Hej!\nVi hörs snart.\nTack för att du väntade.")).toBe(
      "Hej!⏎ Vi hörs snart.⏎ Tack för att du väntade."
    );
  });

  it("keeps a leading and a trailing newline visible", () => {
    expect(displayify("\nTack!")).toBe("⏎ Tack!");
    expect(displayify("Tack!\n")).toBe("Tack!⏎ ");
  });

  it("keeps consecutive newlines apart", () => {
    expect(displayify("a\n\nb")).toBe("a⏎ ⏎ b");
  });
});

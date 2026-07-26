import { describe, expect, it } from "vitest";
import { EMOTICONS, matchWindow, matchWindows } from "./caret";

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

// The soft window resets at everything the strict one does, plus commas,
// emoticons and emoji - so it is always a suffix of the strict window.
describe("matchWindows", () => {
  it("exports the agreed emoticon list", () => {
    expect(EMOTICONS).toEqual([":)", ":(", ":D", ";)", ":P", "<3"]);
  });

  it("leaves the strict window untouched by soft boundaries", () => {
    expect(matchWindows("Hej, tack :) 😀 kan du").strict).toBe(
      "Hej, tack :) 😀 kan du"
    );
    expect(matchWindows("Hej! Tack, kan du").strict).toBe(" Tack, kan du");
    expect(matchWindow("Hej, kan du")).toBe("Hej, kan du");
  });

  it("collapses onto the strict window when nothing soft follows it", () => {
    expect(matchWindows("Kan du skicka")).toEqual({
      strict: "Kan du skicka",
      soft: "Kan du skicka",
    });
    expect(matchWindows("Hej! Kan du")).toEqual({
      strict: " Kan du",
      soft: " Kan du",
    });
    expect(matchWindows("")).toEqual({ strict: "", soft: "" });
  });

  it("resets the soft window after a comma", () => {
    expect(matchWindows("Hej, kan du")).toEqual({
      strict: "Hej, kan du",
      soft: " kan du",
    });
  });

  it("resets the soft window after any of the emoticons", () => {
    for (const emoticon of EMOTICONS) {
      expect(matchWindows(`Tack ${emoticon} kan du`).soft).toBe(" kan du");
    }
  });

  it("resets the soft window after an emoji", () => {
    expect(matchWindows("Tack 😀 kan du")).toEqual({
      strict: "Tack 😀 kan du",
      soft: " kan du",
    });
    // A ZWJ sequence ends on a pictographic character of its own, so the
    // boundary lands after the whole cluster.
    expect(matchWindows("Tack 👨‍👩‍👧 kan du").soft).toBe(" kan du");
  });

  // What a picker or a phone keyboard actually emits: the pictograph is
  // followed by components, so the last codepoint before the space is not
  // itself pictographic. The heart and the warning sign each carry a trailing
  // U+FE0F; the last two are spelled as escapes to keep them legible.
  it("resets the soft window after a composed emoji sequence", () => {
    const composed = {
      "heart + VS16": "❤️",
      "warning + VS16": "⚠️",
      "thumbs up + skin tone": "\u{1F44D}\u{1F3FD}",
      "SE flag (two regional indicators)": "\u{1F1F8}\u{1F1EA}",
    };
    for (const [name, emoji] of Object.entries(composed)) {
      const before = `Tack ${emoji} kan du`;
      expect([name, matchWindows(before).soft]).toEqual([name, " kan du"]);
      expect(matchWindows(before).strict).toBe(before);
    }
  });

  it("does not reset the soft window on a digit", () => {
    // Emoji components cover ASCII digits, # and *, so a boundary must never
    // rest on one: "Kan du 12 nya" is one window, not two.
    expect(matchWindows("Kan du 12 nya").soft).toBe("Kan du 12 nya");
    expect(matchWindows("Kan du #4 nya").soft).toBe("Kan du #4 nya");
    expect(matchWindows("Kan du 4* nya").soft).toBe("Kan du 4* nya");
  });

  it("keeps decimals and domains whole in both windows", () => {
    for (const before of ["Avgång 12,30 från", "Avgång 12.30 från", "Se sj.se för"]) {
      expect(matchWindows(before)).toEqual({ strict: before, soft: before });
    }
  });

  it("ignores a soft boundary that no whitespace follows", () => {
    expect(matchWindows("Tack :)").soft).toBe("Tack :)");
    expect(matchWindows("Tack :)nu").soft).toBe("Tack :)nu");
    expect(matchWindows("Tack,").soft).toBe("Tack,");
    expect(matchWindows("Tack 😀").soft).toBe("Tack 😀");
  });

  it("does not require whitespace before an emoticon", () => {
    expect(matchWindows("Tack:D kan du").soft).toBe(" kan du");
  });

  it("takes the last boundary of either kind", () => {
    // Soft boundary after the strict one: a proper suffix of the strict window.
    expect(matchWindows("Hej. Tack, kan du")).toEqual({
      strict: " Tack, kan du",
      soft: " kan du",
    });
    // Strict boundary after the soft one: both windows land in the same place.
    expect(matchWindows("Hej, tack. Kan du")).toEqual({
      strict: " Kan du",
      soft: " Kan du",
    });
  });

  it("starts both windows after the last newline", () => {
    expect(matchWindows("Hej, tack\nKan du, snälla")).toEqual({
      strict: "Kan du, snälla",
      soft: " snälla",
    });
  });

  it("keeps trailing whitespace the user typed", () => {
    expect(matchWindows("Hej, ")).toEqual({ strict: "Hej, ", soft: " " });
  });

  // The property the controller rests on: comparing both windows can never be
  // stricter than comparing the strict one alone, because soft is derived from
  // it. If this ever breaks, accept()'s re-validation has changed meaning.
  it("always leaves the soft window a suffix of the strict one", () => {
    for (const before of [
      "",
      "Kan du skicka",
      "Hej!\nKan du skicka",
      "Hej. Kan du",
      "Hej, kan du",
      "Hej, ",
      "Tack :) Kan du",
      "Tack:D kan du",
      "Tack 😀 kan du",
      "Tack ❤️ kan du",
      "Tack \u{1F44D}\u{1F3FD} kan du",
      "Hej \u{1F1F8}\u{1F1EA} kan du",
      "Avgång 12,30 från",
      "Kan du 12 nya",
      "Hej. Tack, kan du",
      "Hej, tack. Kan du",
      "Hej, tack\nKan du, snälla",
    ]) {
      const { strict, soft } = matchWindows(before);
      expect([before, strict.endsWith(soft)]).toEqual([before, true]);
    }
  });
});

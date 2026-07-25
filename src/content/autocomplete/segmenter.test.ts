import { describe, expect, it } from "vitest";
import { segmentContent } from "./segmenter";

const SE = { templateId: "t1", language: "SE", templateIndex: 0 } as const;

describe("segmentContent", () => {
  it("keeps a line without a terminator as a single segment", () => {
    const segments = segmentContent("Ingen punkt här", SE);
    expect(segments.map((s) => s.text)).toEqual(["Ingen punkt här"]);
  });

  it("splits a line into sentences and keeps the terminator attached", () => {
    const segments = segmentContent("Hej! Hur mår du? Bra.", SE);
    expect(segments.map((s) => s.text)).toEqual(["Hej!", "Hur mår du?", "Bra."]);
  });

  it("keeps a run of terminators attached to its sentence", () => {
    const segments = segmentContent("Va?! Jaså...", SE);
    expect(segments.map((s) => s.text)).toEqual(["Va?!", "Jaså..."]);
  });

  it("does not split on a period that is not followed by whitespace", () => {
    const segments = segmentContent("Biljetten kostar 3.50 kr", SE);
    expect(segments.map((s) => s.text)).toEqual(["Biljetten kostar 3.50 kr"]);
  });

  it("chains sentences on the same line with a space and new lines with a newline", () => {
    const segments = segmentContent("Hej! Hur mår du?\nTack på förhand!", SE);
    expect(segments.map((s) => s.text)).toEqual([
      "Hej!",
      "Hur mår du?",
      "Tack på förhand!",
    ]);
    // The first segment's separator is never used, so it is not asserted.
    expect(segments.slice(1).map((s) => s.separator)).toEqual([" ", "\n"]);
  });

  it("collapses consecutive empty lines into a single newline separator", () => {
    const segments = segmentContent("Rad ett.\n\n\nRad två.", SE);
    expect(segments.map((s) => s.text)).toEqual(["Rad ett.", "Rad två."]);
    expect(segments[1].separator).toBe("\n");
  });

  it("trims segments and drops empty ones", () => {
    const segments = segmentContent("  Hej!  \n   \n  Då då.  ", SE);
    expect(segments.map((s) => s.text)).toEqual(["Hej!", "Då då."]);
  });

  it("returns nothing for whitespace-only content", () => {
    expect(segmentContent("   \n  \n", SE)).toEqual([]);
  });

  it("records template id, language, template index and a running segment index", () => {
    const segments = segmentContent("Ett. Två.\nTre.", {
      templateId: "abc",
      language: "EN",
      templateIndex: 3,
    });
    expect(segments.map((s) => s.segmentIndex)).toEqual([0, 1, 2]);
    expect(
      segments.every(
        (s) =>
          s.templateId === "abc" && s.language === "EN" && s.templateIndex === 3
      )
    ).toBe(true);
  });

  it("anchors every word start, treating åäö as ordinary letters", () => {
    const [segment] = segmentContent("Hej på dig", SE);
    expect(segment.anchors).toEqual([0, 4, 7]);
    expect(segment.anchors.map((a) => segment.text.slice(a))).toEqual([
      "Hej på dig",
      "på dig",
      "dig",
    ]);
  });

  it("anchors only real word starts inside a run of whitespace", () => {
    const [segment] = segmentContent("Hej  på dig", SE);
    expect(segment.anchors).toEqual([0, 5, 8]);
  });
});

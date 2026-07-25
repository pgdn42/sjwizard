import { describe, expect, it } from "vitest";
import { buildIndex, match, nextSegment } from "./matcher";
import type {
  ChatTemplateMirror,
  CorpusIndex,
  Match,
  MirrorTemplate,
} from "./types";

const SE_GREETING =
  "Hej!\nKan du skicka ditt bokningsnummer så kikar jag på det?\nTack på förhand!";
const EN_GREETING =
  "Hi, you are chatting with Daniel. Could I have your booking number, it usually starts with W and consists of 8 letters and numbers? Thank you.";

const BOOKING_SENTENCE =
  "Kan du skicka ditt bokningsnummer så kikar jag på det?";
const BOOKING_COMPLETION = "icka ditt bokningsnummer så kikar jag på det?";
const EN_BOOKING_SENTENCE =
  "Could I have your booking number, it usually starts with W and consists of 8 letters and numbers?";

const tpl = (id: string, contentSE: string, contentEN = ""): MirrorTemplate => ({
  id,
  labelSE: id,
  contentSE,
  labelEN: id,
  contentEN,
});

const mirror = (...templates: MirrorTemplate[]): ChatTemplateMirror => ({
  updatedAt: "2026-01-01T00:00:00.000Z",
  templates,
});

const greetingIndex = () =>
  buildIndex(mirror(tpl("greeting", SE_GREETING, EN_GREETING)));

/** match() that fails the test instead of returning null, so fields stay typed. */
const expectMatch = (index: CorpusIndex, window: string): Match => {
  const result = match(index, window);
  if (result === null) {
    throw new Error(`expected a match for ${JSON.stringify(window)}`);
  }
  return result;
};

describe("match", () => {
  it("completes mid-word from the start of a sentence", () => {
    expect(match(greetingIndex(), "kan du sk")).toEqual({
      completion: BOOKING_COMPLETION,
      templateId: "greeting",
      language: "SE",
      segmentIndex: 1,
    });
  });

  it("matches case-insensitively", () => {
    expect(expectMatch(greetingIndex(), "Kan du sk").completion).toBe(
      BOOKING_COMPLETION
    );
    expect(expectMatch(greetingIndex(), "KAN DU SK").completion).toBe(
      BOOKING_COMPLETION
    );
    // Å has to fold to å - case folding cannot be ASCII only.
    expect(expectMatch(greetingIndex(), "TACK PÅ F").completion).toBe("örhand!");
  });

  it("returns only the remainder, never the text the user typed", () => {
    // The template reads "Hej!" - the typed lowercase "hej" is not echoed back.
    expect(expectMatch(greetingIndex(), "hej").completion).toBe("!");
  });

  it("ignores leading whitespace in the window", () => {
    expect(expectMatch(greetingIndex(), "   kan du sk").completion).toBe(
      BOOKING_COMPLETION
    );
  });

  it("collapses whitespace runs in the window and slices the original text", () => {
    expect(expectMatch(greetingIndex(), "kan  du sk").completion).toBe(
      BOOKING_COMPLETION
    );
  });

  it("preserves the template's own spacing in the completion", () => {
    const index = buildIndex(mirror(tpl("spaced", "Kan  du skicka det?")));
    expect(expectMatch(index, "kan").completion).toBe("  du skicka det?");
    expect(expectMatch(index, "kan du").completion).toBe(" skicka det?");
  });

  it("matches from a word start in the middle of a sentence", () => {
    expect(match(greetingIndex(), "it usually")).toEqual({
      completion: " starts with W and consists of 8 letters and numbers?",
      templateId: "greeting",
      language: "EN",
      segmentIndex: 1,
    });
  });

  it("keeps åäö intact on both sides of the match boundary", () => {
    expect(expectMatch(greetingIndex(), "så kik").completion).toBe(
      "ar jag på det?"
    );
    expect(expectMatch(greetingIndex(), "tack på f").completion).toBe(
      "örhand!"
    );
  });

  it("requires at least three non-whitespace characters", () => {
    const index = greetingIndex();
    expect(match(index, "")).toBeNull();
    expect(match(index, "   ")).toBeNull();
    expect(match(index, "ka")).toBeNull();
    expect(match(index, "  ka  ")).toBeNull();
    expect(match(index, "k a")).toBeNull();
    expect(match(index, "kan")).not.toBeNull();
  });

  it("prefers a sentence-start anchor over a mid-sentence one in an earlier template", () => {
    const index = buildIndex(
      mirror(
        tpl("a", "Du kan boka om resan i appen."),
        tpl("b", "Boka om biljetten här.")
      )
    );
    expect(match(index, "boka om")).toEqual({
      completion: " biljetten här.",
      templateId: "b",
      language: "SE",
      segmentIndex: 0,
    });
  });

  it("prefers the earlier template when both match at a sentence start", () => {
    const index = buildIndex(
      mirror(
        tpl("first", "Tack för ditt tålamod."),
        tpl("second", "Tack för att du väntade.")
      )
    );
    const result = expectMatch(index, "tack för");
    expect(result.templateId).toBe("first");
    expect(result.completion).toBe(" ditt tålamod.");
  });

  it("prefers SE over EN inside the same template", () => {
    const index = buildIndex(
      mirror(tpl("bi", "Hej och välkommen.", "Hej och welcome."))
    );
    expect(match(index, "hej och")).toEqual({
      completion: " välkommen.",
      templateId: "bi",
      language: "SE",
      segmentIndex: 0,
    });
  });

  it("skips a language whose content is empty or whitespace only", () => {
    const empty = buildIndex(mirror(tpl("se-only", "Vi hörs snart.", "")));
    expect(empty.segments.map((s) => s.language)).toEqual(["SE"]);

    const blank = buildIndex(mirror(tpl("se-only", "Vi hörs snart.", "   \n ")));
    expect(blank.segments.map((s) => s.language)).toEqual(["SE"]);
  });

  it("returns an empty completion when the window reaches the end of a segment", () => {
    expect(match(greetingIndex(), "hej!")).toEqual({
      completion: "",
      templateId: "greeting",
      language: "SE",
      segmentIndex: 0,
    });
  });
});

describe("nextSegment", () => {
  it("chains to the next segment of the same template and language", () => {
    const index = greetingIndex();
    const completed = expectMatch(index, "hej!");
    expect(
      nextSegment(
        index,
        completed.templateId,
        completed.language,
        completed.segmentIndex
      )
    ).toEqual({
      text: BOOKING_SENTENCE,
      separator: "\n",
      segmentIndex: 1,
    });
  });

  it("carries a space separator for sentences that shared a line", () => {
    expect(nextSegment(greetingIndex(), "greeting", "EN", 0)).toEqual({
      text: EN_BOOKING_SENTENCE,
      separator: " ",
      segmentIndex: 1,
    });
  });

  it("returns null at the end of a template", () => {
    const index = greetingIndex();
    const completed = expectMatch(index, "tack på förhand!");
    expect(completed.completion).toBe("");
    expect(completed.segmentIndex).toBe(2);
    expect(
      nextSegment(
        index,
        completed.templateId,
        completed.language,
        completed.segmentIndex
      )
    ).toBeNull();
  });

  it("returns null for an unknown template", () => {
    expect(nextSegment(greetingIndex(), "missing", "SE", 0)).toBeNull();
  });
});

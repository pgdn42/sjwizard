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

/** The v2 metadata, defaulted the way an untouched template carries it. */
type Meta = Pick<MirrorTemplate, "completeWhole" | "triggersSE" | "triggersEN">;

const tpl = (
  id: string,
  contentSE: string,
  contentEN = "",
  meta: Partial<Meta> = {}
): MirrorTemplate => ({
  id,
  labelSE: id,
  contentSE,
  labelEN: id,
  contentEN,
  completeWhole: false,
  triggersSE: [],
  triggersEN: [],
  ...meta,
});

const mirror = (...templates: MirrorTemplate[]): ChatTemplateMirror => ({
  updatedAt: "2026-01-01T00:00:00.000Z",
  templates,
});

const greetingIndex = () =>
  buildIndex(mirror(tpl("greeting", SE_GREETING, EN_GREETING)));

const TRIGGER_SE = "Hej!\nVad kan jag hjälpa dig med?";
const TRIGGER_EN = "Hi!\nHow can I help you?";

const triggerIndex = () =>
  buildIndex(
    mirror(
      tpl("greet", TRIGGER_SE, TRIGGER_EN, {
        triggersSE: ["gm"],
        triggersEN: ["gmen"],
      })
    )
  );

const WHOLE_SE = "Hej! Vi hörs snart.\nTack för att du väntade.";
/** Everything after the first segment, with the separators it really carries. */
const WHOLE_REMAINDER = " Vi hörs snart.\nTack för att du väntade.";

const wholeIndex = () =>
  buildIndex(mirror(tpl("whole", WHOLE_SE, "", { completeWhole: true })));

/** The same template with both languages filled in - the two runs sit in one
 *  index, so a remainder that ignored the language would splice them together. */
const BI_WHOLE_EN = "Hello! We speak soon.\nThank you for waiting.";
const BI_WHOLE_EN_REMAINDER = " We speak soon.\nThank you for waiting.";

const biWholeIndex = () =>
  buildIndex(
    mirror(tpl("bi-whole", WHOLE_SE, BI_WHOLE_EN, { completeWhole: true }))
  );

/** A caret on a line with no soft boundary: both windows are the same text. */
const w = (window: string) => ({ strict: window, soft: window });

/** match() that fails the test instead of returning null, so fields stay typed. */
const expectMatch = (
  index: CorpusIndex,
  windows: { strict: string; soft: string }
): Match => {
  const result = match(index, windows);
  if (result === null) {
    throw new Error(`expected a match for ${JSON.stringify(windows)}`);
  }
  return result;
};

describe("match", () => {
  it("completes mid-word from the start of a sentence", () => {
    expect(match(greetingIndex(), w("kan du sk"))).toEqual({
      completion: BOOKING_COMPLETION,
      templateId: "greeting",
      language: "SE",
      segmentIndex: 1,
      kind: "continuation",
      replaceLength: 0,
    });
  });

  it("matches case-insensitively", () => {
    expect(expectMatch(greetingIndex(), w("Kan du sk")).completion).toBe(
      BOOKING_COMPLETION
    );
    expect(expectMatch(greetingIndex(), w("KAN DU SK")).completion).toBe(
      BOOKING_COMPLETION
    );
    // Å has to fold to å - case folding cannot be ASCII only.
    expect(expectMatch(greetingIndex(), w("TACK PÅ F")).completion).toBe(
      "örhand!"
    );
  });

  it("returns only the remainder, never the text the user typed", () => {
    // The template reads "Hej!" - the typed lowercase "hej" is not echoed back.
    expect(expectMatch(greetingIndex(), w("hej")).completion).toBe("!");
  });

  it("ignores leading whitespace in the window", () => {
    expect(expectMatch(greetingIndex(), w("   kan du sk")).completion).toBe(
      BOOKING_COMPLETION
    );
  });

  it("collapses whitespace runs in the window and slices the original text", () => {
    expect(expectMatch(greetingIndex(), w("kan  du sk")).completion).toBe(
      BOOKING_COMPLETION
    );
  });

  it("preserves the template's own spacing in the completion", () => {
    const index = buildIndex(mirror(tpl("spaced", "Kan  du skicka det?")));
    expect(expectMatch(index, w("kan")).completion).toBe("  du skicka det?");
    expect(expectMatch(index, w("kan du")).completion).toBe(" skicka det?");
  });

  it("matches from a word start in the middle of a sentence", () => {
    expect(match(greetingIndex(), w("it usually"))).toEqual({
      completion: " starts with W and consists of 8 letters and numbers?",
      templateId: "greeting",
      language: "EN",
      segmentIndex: 1,
      kind: "continuation",
      replaceLength: 0,
    });
  });

  it("keeps åäö intact on both sides of the match boundary", () => {
    expect(expectMatch(greetingIndex(), w("så kik")).completion).toBe(
      "ar jag på det?"
    );
    expect(expectMatch(greetingIndex(), w("tack på f")).completion).toBe(
      "örhand!"
    );
  });

  it("requires at least three non-whitespace characters", () => {
    const index = greetingIndex();
    expect(match(index, w(""))).toBeNull();
    expect(match(index, w("   "))).toBeNull();
    expect(match(index, w("ka"))).toBeNull();
    expect(match(index, w("  ka  "))).toBeNull();
    expect(match(index, w("k a"))).toBeNull();
    expect(match(index, w("kan"))).not.toBeNull();
  });

  it("prefers a sentence-start anchor over a mid-sentence one in an earlier template", () => {
    const index = buildIndex(
      mirror(
        tpl("a", "Du kan boka om resan i appen."),
        tpl("b", "Boka om biljetten här.")
      )
    );
    expect(match(index, w("boka om"))).toEqual({
      completion: " biljetten här.",
      templateId: "b",
      language: "SE",
      segmentIndex: 0,
      kind: "continuation",
      replaceLength: 0,
    });
  });

  it("prefers the earlier template when both match at a sentence start", () => {
    const index = buildIndex(
      mirror(
        tpl("first", "Tack för ditt tålamod."),
        tpl("second", "Tack för att du väntade.")
      )
    );
    const result = expectMatch(index, w("tack för"));
    expect(result.templateId).toBe("first");
    expect(result.completion).toBe(" ditt tålamod.");
  });

  it("prefers SE over EN inside the same template", () => {
    const index = buildIndex(
      mirror(tpl("bi", "Hej och välkommen.", "Hej och welcome."))
    );
    expect(match(index, w("hej och"))).toEqual({
      completion: " välkommen.",
      templateId: "bi",
      language: "SE",
      segmentIndex: 0,
      kind: "continuation",
      replaceLength: 0,
    });
  });

  it("skips a language whose content is empty or whitespace only", () => {
    const empty = buildIndex(mirror(tpl("se-only", "Vi hörs snart.", "")));
    expect(empty.segments.map((s) => s.language)).toEqual(["SE"]);

    const blank = buildIndex(mirror(tpl("se-only", "Vi hörs snart.", "   \n ")));
    expect(blank.segments.map((s) => s.language)).toEqual(["SE"]);
  });

  it("returns an empty completion when the window reaches the end of a segment", () => {
    expect(match(greetingIndex(), w("hej!"))).toEqual({
      completion: "",
      templateId: "greeting",
      language: "SE",
      segmentIndex: 0,
      kind: "continuation",
      replaceLength: 0,
    });
  });

  it("falls back to the soft window when the strict one matches nothing", () => {
    const index = greetingIndex();
    // Strict carries a preamble no template knows; soft starts at the code the
    // agent actually typed after the comma.
    expect(match(index, { strict: "Ja, kan du sk", soft: "kan du sk" })).toEqual(
      {
        completion: BOOKING_COMPLETION,
        templateId: "greeting",
        language: "SE",
        segmentIndex: 1,
        kind: "continuation",
        replaceLength: 0,
      }
    );
  });

  it("prefers the strict window's sentence match over the soft window's", () => {
    const index = buildIndex(
      mirror(
        tpl("soft", "Kan du skicka det?"),
        tpl("strict", "Ja, kan du skicka bilden?")
      )
    );
    // Both windows match something; the strict one is scanned first, so the
    // later template wins on the strength of explaining more typed text.
    expect(
      expectMatch(index, { strict: "Ja, kan du sk", soft: "kan du sk" })
        .templateId
    ).toBe("strict");
  });
});

describe("nextSegment", () => {
  it("chains to the next segment of the same template and language", () => {
    const index = greetingIndex();
    const completed = expectMatch(index, w("hej!"));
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
    const completed = expectMatch(index, w("tack på förhand!"));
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

  it("hands back the whole remainder for a completeWhole template", () => {
    const index = wholeIndex();
    // One piece, real separators inside, the first separator kept outside the
    // text - so the controller's chained display and insert stay unchanged.
    expect(nextSegment(index, "whole", "SE", 0)).toEqual({
      text: "Vi hörs snart.\nTack för att du väntade.",
      separator: " ",
      segmentIndex: 2,
    });
    expect(nextSegment(index, "whole", "SE", 1)).toEqual({
      text: "Tack för att du väntade.",
      separator: "\n",
      segmentIndex: 2,
    });
  });

  it("returns null at the end of a completeWhole template", () => {
    expect(nextSegment(wholeIndex(), "whole", "SE", 2)).toBeNull();
  });
});

// --- v2: trigger keywords --------------------------------------------------

describe("match - triggers", () => {
  it("offers the whole template for an exactly typed trigger", () => {
    expect(match(triggerIndex(), w("gm"))).toEqual({
      completion: TRIGGER_SE,
      templateId: "greet",
      language: "SE",
      // The last segment, so nothing is left to chain after the insert.
      segmentIndex: 1,
      kind: "trigger",
      replaceLength: 2,
    });
  });

  it("offers the content of the language the trigger belongs to", () => {
    expect(expectMatch(triggerIndex(), w("gmen"))).toEqual({
      completion: TRIGGER_EN,
      templateId: "greet",
      language: "EN",
      segmentIndex: 1,
      kind: "trigger",
      replaceLength: 4,
    });
  });

  it("normalizes casing and whitespace on both sides", () => {
    const index = buildIndex(
      mirror(tpl("code", TRIGGER_SE, "", { triggersSE: ["Bok Nr"] }))
    );
    const hit = expectMatch(index, w("  BOK   NR"));
    expect(hit.kind).toBe("trigger");
    expect(hit.completion).toBe(TRIGGER_SE);
    // Raw characters, leading whitespace excluded - what accept has to replace.
    expect(hit.replaceLength).toBe(8);
  });

  it("skips triggers shorter than two characters when indexing", () => {
    const index = buildIndex(
      mirror(tpl("code", TRIGGER_SE, "", { triggersSE: ["b", " x ", "gm"] }))
    );
    expect(index.triggers.map((entry) => entry.norm)).toEqual(["gm"]);
    expect(match(index, w("b"))).toBeNull();
  });

  it("enforces the two-character minimum at query time too", () => {
    const index = triggerIndex();
    // Whatever the mirror carries, a one-character window never fires.
    index.triggers.push({
      norm: "g",
      templateId: "greet",
      language: "SE",
      templateIndex: 0,
      content: TRIGGER_SE,
      lastSegmentIndex: 1,
    });
    expect(match(index, w("g"))).toBeNull();
  });

  it("outranks a sentence the same window would also match", () => {
    const sentenceOnly = buildIndex(mirror(tpl("sentence", "Boka om resan.")));
    // Control: the window is a perfectly good sentence match on its own.
    expect(expectMatch(sentenceOnly, w("boka")).kind).toBe("continuation");

    const index = buildIndex(
      mirror(
        tpl("sentence", "Boka om resan."),
        tpl("code", "Hej och välkommen!", "", { triggersSE: ["boka"] })
      )
    );
    expect(match(index, w("boka"))).toEqual({
      completion: "Hej och välkommen!",
      templateId: "code",
      language: "SE",
      segmentIndex: 0,
      kind: "trigger",
      replaceLength: 4,
    });
  });

  it("checks the strict window against every trigger before the soft one", () => {
    const index = buildIndex(
      mirror(
        tpl("soft", "Mjuk mall.", "", { triggersSE: ["mk"] }),
        tpl("strict", "Strikt mall.", "", { triggersSE: ["hej :) mk"] })
      )
    );
    // The soft trigger sits in the earlier template, so index order alone would
    // pick it - the strict window is tried against all of them first.
    expect(match(index, { strict: "Hej :) mk", soft: "mk" })).toEqual({
      completion: "Strikt mall.",
      templateId: "strict",
      language: "SE",
      segmentIndex: 0,
      kind: "trigger",
      replaceLength: 9,
    });
  });

  it("fires on the soft window and replaces only the code, not the preamble", () => {
    const index = buildIndex(
      mirror(tpl("soft", "Mjuk mall.", "", { triggersSE: ["mk"] }))
    );
    expect(match(index, { strict: "Hej, mk", soft: "mk" })).toEqual({
      completion: "Mjuk mall.",
      templateId: "soft",
      language: "SE",
      segmentIndex: 0,
      kind: "trigger",
      // Two characters: "Hej, " stays exactly as the agent typed it.
      replaceLength: 2,
    });
  });

  it("prefers a soft-window trigger over a strict-window sentence", () => {
    const sentence = tpl("sentence", "Hej, mk är en mening.");
    const windows = { strict: "Hej, mk", soft: "mk" };
    // Control: the strict window is a sentence match in its own right - both
    // trigger tiers still run ahead of it.
    expect(expectMatch(buildIndex(mirror(sentence)), windows).kind).toBe(
      "continuation"
    );

    const index = buildIndex(
      mirror(sentence, tpl("code", "Kodmallen.", "", { triggersSE: ["mk"] }))
    );
    expect(expectMatch(index, windows)).toEqual({
      completion: "Kodmallen.",
      templateId: "code",
      language: "SE",
      segmentIndex: 0,
      kind: "trigger",
      replaceLength: 2,
    });
  });

  it("settles ties by template order", () => {
    const index = buildIndex(
      mirror(
        tpl("first", "Första mallen.", "", { triggersSE: ["mk"] }),
        tpl("second", "Andra mallen.", "", { triggersSE: ["mk"] })
      )
    );
    expect(expectMatch(index, w("mk")).templateId).toBe("first");
  });

  it("prefers SE over EN inside the same template", () => {
    const index = buildIndex(
      mirror(
        tpl("bi", "Svenska mallen.", "English template.", {
          triggersSE: ["mk"],
          triggersEN: ["mk"],
        })
      )
    );
    const hit = expectMatch(index, w("mk"));
    expect(hit.language).toBe("SE");
    expect(hit.completion).toBe("Svenska mallen.");
  });

  it("does not fire when the window only starts with or contains the code", () => {
    const index = buildIndex(
      mirror(tpl("code", "Hej och välkommen!", "", { triggersSE: ["bok"] }))
    );
    expect(match(index, w("bokning"))).toBeNull();
    expect(match(index, w("mitt bok"))).toBeNull();
    // A space after the code means the agent moved on to a sentence.
    expect(match(index, w("bok "))).toBeNull();
  });

  it("indexes no trigger for a language with no content", () => {
    const empty = buildIndex(
      mirror(tpl("se-only", "Vi hörs snart.", "", { triggersEN: ["book"] }))
    );
    expect(empty.triggers).toEqual([]);
    expect(match(empty, w("book"))).toBeNull();

    const blank = buildIndex(
      mirror(tpl("se-only", "Vi hörs snart.", "  \n ", { triggersEN: ["book"] }))
    );
    expect(blank.triggers).toEqual([]);
  });

  it("leaves nothing to chain after a trigger", () => {
    const index = triggerIndex();
    const hit = expectMatch(index, w("gm"));
    expect(
      nextSegment(index, hit.templateId, hit.language, hit.segmentIndex)
    ).toBeNull();
  });
});

// --- v2: completeWhole -----------------------------------------------------

describe("match - completeWhole", () => {
  it("extends the completion through every remaining segment", () => {
    expect(match(wholeIndex(), w("hej"))).toEqual({
      completion: "!" + WHOLE_REMAINDER,
      templateId: "whole",
      language: "SE",
      // The last segment, so the post-accept chain finds nothing.
      segmentIndex: 2,
      kind: "continuation",
      replaceLength: 0,
    });
  });

  it("extends from a segment in the middle of the template", () => {
    expect(expectMatch(wholeIndex(), w("vi hö"))).toEqual({
      completion: "rs snart.\nTack för att du väntade.",
      templateId: "whole",
      language: "SE",
      segmentIndex: 2,
      kind: "continuation",
      replaceLength: 0,
    });
  });

  it("keeps the empty-completion signal on the last segment", () => {
    // Nothing follows, so there is nothing to extend with - and the controller
    // still gets the v1 signal that the sentence was typed out in full.
    expect(expectMatch(wholeIndex(), w("tack för att du väntade."))).toEqual({
      completion: "",
      templateId: "whole",
      language: "SE",
      segmentIndex: 2,
      kind: "continuation",
      replaceLength: 0,
    });
  });

  it("leaves nothing to chain after the whole template", () => {
    const index = wholeIndex();
    const hit = expectMatch(index, w("hej"));
    expect(
      nextSegment(index, hit.templateId, hit.language, hit.segmentIndex)
    ).toBeNull();
  });

  it("leaves an unflagged template on the v1 single-segment completion", () => {
    const index = buildIndex(mirror(tpl("plain", WHOLE_SE)));
    expect(match(index, w("hej"))).toEqual({
      completion: "!",
      templateId: "plain",
      language: "SE",
      segmentIndex: 0,
      kind: "continuation",
      replaceLength: 0,
    });
  });

  // Both languages of a flagged template live in the same segment list, one run
  // after the other. The remainder walks that list, so nothing but its language
  // filter keeps a Swedish completion from running straight on into the English
  // content - which would put both halves into a customer's message on one Tab.
  it("runs a Swedish completion to the end of the Swedish content only", () => {
    const hit = expectMatch(biWholeIndex(), w("hej"));
    expect(hit).toEqual({
      completion: "!" + WHOLE_REMAINDER,
      templateId: "bi-whole",
      language: "SE",
      // The last Swedish segment, not the last segment of the template.
      segmentIndex: 2,
      kind: "continuation",
      replaceLength: 0,
    });
    expect(hit.completion).not.toContain("We speak soon");
  });

  it("runs an English completion to the end of the English content only", () => {
    const hit = expectMatch(biWholeIndex(), w("hello"));
    expect(hit).toEqual({
      completion: "!" + BI_WHOLE_EN_REMAINDER,
      templateId: "bi-whole",
      language: "EN",
      segmentIndex: 2,
      kind: "continuation",
      replaceLength: 0,
    });
    expect(hit.completion).not.toContain("Vi hörs snart");
  });

  // Ids come from Firestore and are unique in practice; a mirror literal is the
  // only way two templates share one. The remainder walks a flat segment list,
  // so without a stop it would run out of the first template and straight into
  // the second - two templates' sentences in one customer message.
  it("stops the remainder at the end of the first template sharing an id", () => {
    const index = buildIndex(
      mirror(
        tpl("dup", "Hej! Vi hörs snart.", "", { completeWhole: true }),
        tpl("dup", "Hej! Vi ses sen.", "", { completeWhole: true })
      )
    );
    const hit = expectMatch(index, w("hej"));
    expect(hit).toEqual({
      completion: "! Vi hörs snart.",
      templateId: "dup",
      language: "SE",
      segmentIndex: 1,
      kind: "continuation",
      replaceLength: 0,
    });
    expect(hit.completion).not.toContain("Vi ses sen");
  });

  it("keeps the chained remainder inside its own language too", () => {
    const index = biWholeIndex();
    expect(nextSegment(index, "bi-whole", "SE", 0)).toEqual({
      text: "Vi hörs snart.\nTack för att du väntade.",
      separator: " ",
      segmentIndex: 2,
    });
    expect(nextSegment(index, "bi-whole", "EN", 0)).toEqual({
      text: "We speak soon.\nThank you for waiting.",
      separator: " ",
      segmentIndex: 2,
    });
    // The Swedish run ends where its own content ends, English or not.
    expect(nextSegment(index, "bi-whole", "SE", 2)).toBeNull();
  });
});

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

// --- Typography ------------------------------------------------------------

describe("match - typographic folding", () => {
  // CXone and pasted text carry curly apostrophes; a keyboard types straight
  // ones. An English contraction puts one within the first three characters,
  // so without folding such a sentence could not be reached at all.
  it("matches a curly apostrophe in the template with a straight one typed", () => {
    const index = buildIndex(mirror(tpl("t", "", "I’ll check that for you.")));
    expect(match(index, w("I'll ch"))).toEqual({
      completion: "eck that for you.",
      templateId: "t",
      language: "EN",
      segmentIndex: 0,
      kind: "continuation",
      replaceLength: 0,
    });
  });

  it("matches a straight apostrophe in the template with a curly one typed", () => {
    const index = buildIndex(mirror(tpl("t", "", "I'll check that for you.")));
    expect(expectMatch(index, w("I’ll ch")).completion).toBe(
      "eck that for you."
    );
  });

  it("reaches a sentence whose apostrophe falls inside the minimum window", () => {
    const index = buildIndex(mirror(tpl("t", "", "I’m on it.")));
    expect(expectMatch(index, w("I'm")).completion).toBe(" on it.");
  });

  it("folds the other apostrophe look-alikes too", () => {
    const index = buildIndex(mirror(tpl("t", "", "It's done.")));
    for (const apostrophe of ["‘", "ʼ", "´"]) {
      expect(expectMatch(index, w(`It${apostrophe}s d`)).completion).toBe(
        "one."
      );
    }
  });

  it("slices the completion from the template, typography included", () => {
    const index = buildIndex(
      mirror(tpl("t", "", "It’s done, we’re on it."))
    );
    // Typed straight, offered curly: the template's own apostrophe is what
    // gets inserted, past a folded character the offsets had to carry.
    expect(expectMatch(index, w("it's d")).completion).toBe(
      "one, we’re on it."
    );
    // The same from a mid-sentence anchor that sits after a folded character.
    expect(expectMatch(index, w("we're o")).completion).toBe("n it.");
  });

  it("folds curly double quotes to straight ones", () => {
    const index = buildIndex(
      mirror(tpl("t", "Gå till ”Mina resor” i appen."))
    );
    expect(expectMatch(index, w('gå till "mina r')).completion).toBe(
      "esor” i appen."
    );
    const low = buildIndex(mirror(tpl("t", "Klicka på „Boka“.")));
    expect(expectMatch(low, w('klicka på "bo')).completion).toBe(
      "ka“."
    );
  });

  it("folds en and em dashes to a hyphen, both ways", () => {
    const en = buildIndex(mirror(tpl("t", "", "It takes 5–10 minutes.")));
    expect(expectMatch(en, w("it takes 5-10 m")).completion).toBe("inutes.");

    const hyphen = buildIndex(mirror(tpl("t", "", "It takes 5-10 minutes.")));
    expect(expectMatch(hyphen, w("it takes 5—10 m")).completion).toBe(
      "inutes."
    );
  });

  it("treats a no-break space as whitespace and collapses it into its run", () => {
    const index = buildIndex(mirror(tpl("t", "Vi hörs snart.")));
    expect(expectMatch(index, w("vi hörs sn")).completion).toBe("art.");
    expect(expectMatch(index, w("vi hörs   sn")).completion).toBe(
      "art."
    );
    // And it still marks a word start.
    expect(expectMatch(index, w("snar")).completion).toBe("t.");
  });

  it("folds trigger codes the same way", () => {
    const index = buildIndex(
      mirror(tpl("code", TRIGGER_SE, "", { triggersSE: ["b’k"] }))
    );
    const hit = expectMatch(index, w("b'k"));
    expect(hit.kind).toBe("trigger");
    expect(hit.replaceLength).toBe(3);
  });
});

// --- Unicode composition ---------------------------------------------------

const COMPOSED = "Tack så mycket för att du väntade!";
const DECOMPOSED = COMPOSED.normalize("NFD");

describe("match - composed and decomposed åäö", () => {
  it("really is comparing two different spellings", () => {
    expect(DECOMPOSED).not.toBe(COMPOSED);
    expect(DECOMPOSED.normalize("NFC")).toBe(COMPOSED);
  });

  it("completes a decomposed template from a composed window", () => {
    const index = buildIndex(mirror(tpl("t", DECOMPOSED)));
    const hit = expectMatch(index, w("Tack så my"));
    // Composed, so it is well-formed and equal to what a keyboard would type.
    expect(hit.completion).toBe("cket för att du väntade!");
  });

  it("completes a composed template from a decomposed window", () => {
    const index = buildIndex(mirror(tpl("t", COMPOSED)));
    expect(
      expectMatch(index, w("Tack så my".normalize("NFD"))).completion
    ).toBe("cket för att du väntade!");
    // From a mid-sentence anchor, where the offsets run past two composed
    // characters before the cut.
    expect(
      expectMatch(index, w("för att du vä".normalize("NFD")))
        .completion
    ).toBe("ntade!");
  });

  it("never cuts a decomposed letter in two", () => {
    // Uncomposed, "Tack sa" was a prefix of the template and the completion
    // began with a bare combining ring. Composed, it is simply not a match.
    const index = buildIndex(mirror(tpl("t", DECOMPOSED)));
    expect(match(index, w("Tack sa"))).toBeNull();
  });

  it("composes a completeWhole remainder too", () => {
    const index = buildIndex(
      mirror(
        tpl("t", "Hej! Vänta.".normalize("NFD"), "", {
          completeWhole: true,
        })
      )
    );
    expect(expectMatch(index, w("hej")).completion).toBe("! Vänta.");
  });

  it("matches a decomposed trigger against a composed one, replacing the raw code", () => {
    const stored = buildIndex(
      mirror(tpl("code", DECOMPOSED, "", { triggersSE: ["hå"] }))
    );
    const typed = "hå".normalize("NFD");
    expect(match(stored, w(typed))).toEqual({
      completion: COMPOSED,
      templateId: "code",
      language: "SE",
      segmentIndex: 0,
      kind: "trigger",
      // Three units really sit in the composer, and accept has to remove all.
      replaceLength: 3,
    });

    const decomposedCode = buildIndex(
      mirror(tpl("code", COMPOSED, "", { triggersSE: [typed] }))
    );
    expect(expectMatch(decomposedCode, w("hå")).replaceLength).toBe(2);
  });
});

// --- A sentence-start hit with nothing to offer ----------------------------

describe("match - dead-end sentence starts", () => {
  const SHORT = tpl("short", "", "Thank you for waiting.");
  const WHOLE = tpl(
    "whole",
    "",
    "Thank you for waiting. I can see the train was late.",
    { completeWhole: true }
  );

  it("passes over an earlier template that has nothing left to offer", () => {
    const index = buildIndex(mirror(SHORT, WHOLE));
    expect(match(index, w("Thank you for waiting."))).toEqual({
      completion: " I can see the train was late.",
      templateId: "whole",
      language: "EN",
      segmentIndex: 1,
      kind: "continuation",
      replaceLength: 0,
    });
  });

  it("offers the same whatever order the two templates rank in", () => {
    const typed = w("Thank you for waiting.");
    expect(match(buildIndex(mirror(SHORT, WHOLE)), typed)).toEqual(
      match(buildIndex(mirror(WHOLE, SHORT)), typed)
    );
  });

  it("passes over it for a later template the controller can chain through", () => {
    const next = tpl(
      "next",
      "",
      "Thank you for waiting. I can see the train was late."
    );
    const index = buildIndex(mirror(SHORT, next));
    const hit = expectMatch(index, w("Thank you for waiting."));
    expect(hit).toMatchObject({ templateId: "next", completion: "" });
    expect(
      nextSegment(index, hit.templateId, hit.language, hit.segmentIndex)?.text
    ).toBe("I can see the train was late.");
  });

  it("keeps the earlier template while it still has characters to offer", () => {
    // The documented tie-break: partial typing is settled by ranking alone.
    const hit = expectMatch(
      buildIndex(mirror(SHORT, WHOLE)),
      w("Thank you for wa")
    );
    expect(hit).toMatchObject({ templateId: "short", completion: "iting." });
  });

  it("keeps the first dead end when no start hit has anything to offer", () => {
    const index = buildIndex(
      mirror(tpl("one", "Tack för idag."), tpl("two", "Tack för idag."))
    );
    expect(match(index, w("tack för idag."))).toEqual({
      completion: "",
      templateId: "one",
      language: "SE",
      segmentIndex: 0,
      kind: "continuation",
      replaceLength: 0,
    });
  });

  it("still ranks a dead end above a mid-sentence hit", () => {
    const index = buildIndex(
      mirror(
        tpl("mid", "Vi säger tack för att du väntade på oss."),
        tpl("start", "Tack för att du väntade")
      )
    );
    // "mid" ranks first and would offer " på oss."; the start hit still wins,
    // with nothing to offer, exactly as before dead ends were set aside.
    expect(
      expectMatch(index, w("tack för att du väntade"))
    ).toMatchObject({ templateId: "start", completion: "" });
  });
});

// --- the chat's language ---------------------------------------------------

describe("match - the chat's language", () => {
  // autocomplete-lang-1: the same code in both fields always fired Swedish, so
  // the English template it was written for could never be reached.
  const sharedCodeIndex = () =>
    buildIndex(
      mirror(
        tpl(
          "bn",
          "Kan du skicka bokningsnumret?",
          "Could you send the booking number?",
          { triggersSE: ["bn"], triggersEN: ["bn"] }
        )
      )
    );

  it("fires a code shared by both languages in the chat's language", () => {
    const index = sharedCodeIndex();
    for (const typed of ["bn", "BN", " bn"]) {
      expect(match(index, w(typed), "EN")).toMatchObject({
        language: "EN",
        completion: "Could you send the booking number?",
        kind: "trigger",
      });
      expect(match(index, w(typed), "SE")?.language).toBe("SE");
    }
  });

  it("falls back to SE for a shared code when the chat's language is unknown", () => {
    const hit = expectMatch(sharedCodeIndex(), w("bn"));
    expect(hit.language).toBe("SE");
    expect(hit.completion).toBe("Kan du skicka bokningsnumret?");
  });

  it("lets a later template's code in the chat's language win over an earlier one's", () => {
    const index = buildIndex(
      mirror(
        tpl("A", "Hej! Hur kan jag hjälpa dig?", "", { triggersSE: ["hi"] }),
        tpl("B", "Hej B.", "Hi! How can I help you?", { triggersEN: ["hi"] })
      )
    );
    expect(match(index, w("hi"), "EN")).toMatchObject({
      templateId: "B",
      language: "EN",
    });
    // Without a preference the ranking order still decides.
    expect(expectMatch(index, w("hi")).templateId).toBe("A");
  });

  it("keeps template order between equal codes of the same language", () => {
    const index = buildIndex(
      mirror(
        tpl("first", "", "First template.", { triggersEN: ["mk"] }),
        tpl("second", "", "Second template.", { triggersEN: ["mk"] })
      )
    );
    expect(match(index, w("mk"), "EN")?.templateId).toBe("first");
  });

  it("falls back to the other language's code when the chat's has none", () => {
    const index = buildIndex(
      mirror(tpl("se", "Svenska mallen.", "", { triggersSE: ["mk"] }))
    );
    expect(match(index, w("mk"), "EN")?.language).toBe("SE");
  });

  // autocomplete-lang-2: a Swedish field holding a truncated copy of the
  // English shadowed the real English text, for Tab and for completeWhole.
  const truncatedCopyIndex = () =>
    buildIndex(
      mirror(
        tpl(
          "promoted",
          "Could you send",
          "Could you send your booking number? Thanks.",
          { completeWhole: true }
        )
      )
    );

  it("completes a truncated SE copy's opening from the EN content in an English chat", () => {
    expect(match(truncatedCopyIndex(), w("Could you se"), "EN")).toEqual({
      completion: "nd your booking number? Thanks.",
      templateId: "promoted",
      language: "EN",
      segmentIndex: 1,
      kind: "continuation",
      replaceLength: 0,
    });
  });

  it("offers the EN remainder once the SE copy is typed out in full", () => {
    // The SE copy is a dead end here, so this holds with or without a
    // preference; the preference must not undo it.
    for (const lang of ["EN", "SE", undefined] as const) {
      expect(
        match(truncatedCopyIndex(), w("Could you send"), lang)
      ).toMatchObject({
        language: "EN",
        completion: " your booking number? Thanks.",
      });
    }
  });

  it("keeps SE first for a shared opening when the chat's language is unknown", () => {
    expect(expectMatch(truncatedCopyIndex(), w("Could you se"))).toMatchObject({
      language: "SE",
      completion: "nd",
    });
  });

  it("completes a first sentence shared by both languages in the chat's language", () => {
    const index = buildIndex(
      mirror(
        tpl("bi", "Hello there. Välkommen till SJ.", "Hello there. Welcome to SJ.")
      )
    );
    const en = expectMatch(index, w("hello th"));
    expect(match(index, w("hello th"), "EN")).toEqual({
      ...en,
      language: "EN",
    });
    expect(match(index, w("hello th"), "SE")?.language).toBe("SE");
    // Chaining stays in the matched language.
    const hit = match(index, w("hello th"), "EN")!;
    expect(
      nextSegment(index, hit.templateId, hit.language, hit.segmentIndex)?.text
    ).toBe("Welcome to SJ.");
  });

  it("prefers the chat's language across templates, ahead of template order", () => {
    const index = buildIndex(
      mirror(
        tpl("se", "Tack för att du väntade.", ""),
        tpl("en", "", "Tack för att du väntade, and welcome back.")
      )
    );
    expect(match(index, w("tack för"), "EN")?.templateId).toBe("en");
    expect(match(index, w("tack för"))?.templateId).toBe("se");
  });

  it("never lifts a mid-sentence hit in the chat's language over a sentence start", () => {
    const index = buildIndex(
      mirror(
        tpl("start", "Tack för att du väntade.", ""),
        tpl("mid", "", "We say tack för att du väntade.")
      )
    );
    expect(match(index, w("tack för"), "EN")).toMatchObject({
      templateId: "start",
      language: "SE",
    });
  });

  it("prefers the chat's language between two mid-sentence hits", () => {
    const index = buildIndex(
      mirror(
        tpl("se", "Vi säger hej och välkommen.", ""),
        tpl("en", "", "We say hej och welcome.")
      )
    );
    expect(match(index, w("hej och"), "EN")).toMatchObject({
      templateId: "en",
      completion: " welcome.",
    });
    expect(match(index, w("hej och"))?.templateId).toBe("se");
  });

  it("never lets a dead end in the chat's language shadow a start with something to offer", () => {
    const index = buildIndex(
      mirror(
        tpl("en-short", "", "Thank you for waiting."),
        tpl("se-long", "Thank you for waiting. Vi hörs.", "")
      )
    );
    expect(match(index, w("Thank you for waiting."), "EN")).toMatchObject({
      templateId: "se-long",
      completion: "",
    });
  });

  it("picks the dead end in the chat's language when nothing has more to offer", () => {
    const index = buildIndex(
      mirror(tpl("se", "Tack för idag.", ""), tpl("en", "", "Tack för idag."))
    );
    expect(match(index, w("tack för idag."), "EN")?.templateId).toBe("en");
    expect(match(index, w("tack för idag."))?.templateId).toBe("se");
  });
});

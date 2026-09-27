import { describe, expect, it } from "vitest";
import type {
  ChatHistoryConversation,
  ChatHistoryMessage,
  ChatHistoryStore,
  ChatLang,
} from "../content/capture/types";
import type {
  ChatTemplateMirror,
  MirrorTemplate,
} from "../content/autocomplete/types";
import {
  IGNORED_SERVICE_SENDERS,
  isPromotable,
  mineSuggestions,
  normalizeKey,
  promotionPrefill,
} from "./mining";

const at = (minute: number): number =>
  new Date(2026, 6, 27, 9, minute).getTime();

/** An agent row with a sender on it - what mining is looking for. */
function agentSaid(
  text: string,
  minute: number,
  overrides: Partial<ChatHistoryMessage> = {}
): ChatHistoryMessage {
  return {
    id: minute + ":" + text.slice(0, 12),
    direction: "agent",
    senderName: "Kim",
    text,
    ts: at(minute),
    ...overrides,
  };
}

function conversation(
  contactNo: string,
  messages: ChatHistoryMessage[],
  lang?: ChatLang
): ChatHistoryConversation {
  return {
    contactNo,
    queue: lang ? "SJ_CI_" + lang.toUpperCase() + "_App" : "",
    lang,
    firstSeenAt: at(0),
    lastSeenAt: at(60),
    messages,
  };
}

function historyOf(
  ...conversations: ChatHistoryConversation[]
): ChatHistoryStore {
  const entries = conversations.map((c) => [c.contactNo, c] as const);
  return { version: 1, conversations: Object.fromEntries(entries) };
}

/** A mirror of templates that are only ever asked for their two contents. */
function mirrorOf(...templates: Partial<MirrorTemplate>[]): ChatTemplateMirror {
  return {
    updatedAt: "",
    templates: templates.map((template, index) => ({
      id: "t" + index,
      labelSE: "",
      contentSE: "",
      labelEN: "",
      contentEN: "",
      completeWhole: false,
      triggersSE: [],
      triggersEN: [],
      ...template,
    })),
  };
}

/** Nothing saved yet: the state mining is most often run in. */
const noTemplates: ChatTemplateMirror = { updatedAt: "", templates: [] };

/** The same line, said `count` times, a minute apart. */
function repeated(text: string, count: number, from = 0): ChatHistoryMessage[] {
  return Array.from({ length: count }, (_, i) => agentSaid(text, from + i));
}

describe("normalizeKey", () => {
  it("folds case and trims the ends", () => {
    expect(normalizeKey("  Hej Igen!  ")).toBe("hej igen!");
  });

  it("collapses every run of whitespace, newlines included", () => {
    expect(normalizeKey("Hej!\n\nVi hörs.")).toBe(normalizeKey("Hej!  Vi hörs."));
  });

  it("composes decomposed Swedish vowels", () => {
    // The same three words twice: å ä ö as single code points, then as a bare
    // vowel followed by its combining mark. Both forms reach storage - one
    // typed, one pasted - and they have to key the same.
    const composed = "Välkommen ombord på tåget, över.";
    const decomposed = "Välkommen ombord på tåget, över.";

    expect(decomposed).not.toBe(composed);
    expect(normalizeKey(decomposed)).toBe(normalizeKey(composed));
  });
});

describe("isPromotable", () => {
  it("takes an agent row with a sender on it", () => {
    expect(isPromotable(agentSaid("Hej!", 0))).toBe(true);
  });

  it("leaves the customer's own lines alone", () => {
    expect(isPromotable(agentSaid("Hej!", 0, { direction: "customer" }))).toBe(
      false
    );
  });

  it("leaves bot and system rows alone, which have no sender", () => {
    expect(
      isPromotable(agentSaid("You are number 2 in the queue.", 0, { senderName: "" }))
    ).toBe(false);
    expect(
      isPromotable(agentSaid("Welcome to SJ.", 0, { senderName: "   " }))
    ).toBe(false);
  });

  it("leaves the survey service alone, however it is spaced", () => {
    expect(IGNORED_SERVICE_SENDERS).toContain("Satisfaction Survey Service");
    expect(
      isPromotable(
        agentSaid("How did we do?", 0, {
          senderName: " Satisfaction Survey Service ",
        })
      )
    ).toBe(false);
  });
});

describe("mineSuggestions", () => {
  it("surfaces a line said three times across conversations", () => {
    const history = historyOf(
      conversation("a", [agentSaid("Tack för att du väntade!", 1)]),
      conversation("b", [agentSaid("Tack för att du väntade!", 2)]),
      conversation("c", [agentSaid("Tack för att du väntade!", 3)])
    );

    expect(mineSuggestions(history, noTemplates)).toEqual([
      {
        key: "tack för att du väntade!",
        count: 3,
        text: "Tack för att du väntade!",
        lang: undefined,
        variants: [
          {
            key: "tack för att du väntade!",
            count: 3,
            text: "Tack för att du väntade!",
            lang: undefined,
            ts: at(3),
          },
        ],
      },
    ]);
  });

  it("leaves a line said twice where it is", () => {
    const history = historyOf(
      conversation("a", [agentSaid("Tack för att du väntade!", 1)]),
      conversation("b", [agentSaid("Tack för att du väntade!", 2)])
    );

    expect(mineSuggestions(history, noTemplates)).toEqual([]);
  });

  it("reads casing and spacing variants as one line", () => {
    const history = historyOf(
      conversation("a", [
        agentSaid("Hej då!", 1),
        agentSaid("HEJ   DÅ!", 2),
        agentSaid("hej\ndå!", 3),
      ])
    );

    const [suggestion] = mineSuggestions(history, noTemplates);
    expect(suggestion.count).toBe(3);
    expect(suggestion.key).toBe("hej då!");
  });

  it("offers the most recent occurrence, verbatim, and its language", () => {
    const history = historyOf(
      conversation("a", [agentSaid("hej   då!", 1), agentSaid("Hej då!", 9)], "se"),
      conversation("b", [agentSaid("HEJ DÅ!", 5)], "en")
    );

    const [suggestion] = mineSuggestions(history, noTemplates);
    expect(suggestion.text).toBe("Hej då!");
    expect(suggestion.lang).toBe("se");
  });

  it("never counts the customer, the bot or the survey service", () => {
    const history = historyOf(
      conversation("a", [
        ...repeated("Kan jag hjälpa till med något mer?", 3).map((m) => ({
          ...m,
          direction: "customer" as const,
        })),
        ...repeated("You are number 2 in the queue.", 3, 10).map((m) => ({
          ...m,
          senderName: "",
        })),
        ...repeated("How did we do today?", 3, 20).map((m) => ({
          ...m,
          senderName: "Satisfaction Survey Service",
        })),
      ])
    );

    expect(mineSuggestions(history, noTemplates)).toEqual([]);
  });

  it("drops a line that is already a Swedish template", () => {
    const history = historyOf(
      conversation("a", repeated("Hej! Vad kan jag hjälpa till med?", 4))
    );
    const mirror = mirrorOf({
      contentSE: "  hej!  vad kan jag hjälpa till med?\n",
    });

    expect(mineSuggestions(history, mirror)).toEqual([]);
  });

  it("drops a line that is already an English template", () => {
    const history = historyOf(
      conversation("a", repeated("Hi! How can I help you today?", 4), "en")
    );
    const mirror = mirrorOf({ contentEN: "HI! HOW CAN I HELP YOU TODAY?" });

    expect(mineSuggestions(history, mirror)).toEqual([]);
  });

  it("stops offering a suggestion once it has been saved", () => {
    // The self-clearing half of the loop: the modal's save reaches the mirror,
    // the page re-reads, and the line it was offering is no longer repeated
    // work - it is a template.
    const history = historyOf(
      conversation("a", repeated("Jag kollar upp det åt dig.", 3))
    );

    const [suggestion] = mineSuggestions(history, noTemplates);
    expect(suggestion.text).toBe("Jag kollar upp det åt dig.");

    const saved = mirrorOf({ contentSE: suggestion.text });
    expect(mineSuggestions(history, saved)).toEqual([]);
  });

  it("puts the most repeated line first, and the most recent one of a tie", () => {
    const history = historyOf(
      conversation("a", repeated("Said four times.", 4, 0)),
      conversation("b", repeated("Tied, and older.", 3, 10)),
      conversation("c", repeated("Tied, and newer.", 3, 20))
    );

    expect(mineSuggestions(history, noTemplates).map((s) => s.text)).toEqual([
      "Said four times.",
      "Tied, and newer.",
      "Tied, and older.",
    ]);
  });

  it("offers ten at most, and drops the least repeated", () => {
    // Eleven lines, each said one more time than the last: the least repeated
    // is the one that falls off the end.
    const lines = Array.from({ length: 11 }, (_, i) => "Line number " + i);
    const history = historyOf(
      ...lines.map((line, i) =>
        conversation("c" + i, repeated(line, 3 + i, i * 20))
      )
    );

    const mined = mineSuggestions(history, noTemplates);
    expect(mined).toHaveLength(10);
    expect(mined[0].text).toBe("Line number 10");
    expect(mined.map((s) => s.text)).not.toContain("Line number 0");
  });
});

describe("mineSuggestions, on lines that are nearly the same", () => {
  it("reads a punctuation difference as the same line said twice", () => {
    const history = historyOf(
      conversation("a", repeated("Hej! Jag kollar på ditt ärende.", 3, 0)),
      conversation("b", repeated("Hej, jag kollar på ditt ärende", 2, 10))
    );

    const mined = mineSuggestions(history, noTemplates);
    expect(mined).toHaveLength(1);
    expect(mined[0].count).toBe(5);
    expect(mined[0].text).toBe("Hej! Jag kollar på ditt ärende.");
    expect(mined[0].variants.map((variant) => variant.text)).toEqual([
      "Hej! Jag kollar på ditt ärende.",
      "Hej, jag kollar på ditt ärende",
    ]);
  });

  it("reads a long line with one word swapped as the same line", () => {
    // Eight words of nine in common: 2·8/(9+9) ≈ 0.89, over the line.
    const strax = "Jag kollar upp det åt dig och återkommer strax.";
    const snart = "Jag kollar upp det åt dig och återkommer snart.";
    const history = historyOf(
      conversation("a", repeated(strax, 3, 0)),
      conversation("b", repeated(snart, 2, 10))
    );

    const mined = mineSuggestions(history, noTemplates);
    expect(mined).toHaveLength(1);
    expect(mined[0].count).toBe(5);
  });

  it("keeps two lines apart when they share too little", () => {
    // Three words of five in common: 2·3/(5+5) = 0.6, under the line.
    const history = historyOf(
      conversation("a", repeated("Tack för ditt tålamod idag.", 3, 0)),
      conversation("b", repeated("Tack för ditt besked imorgon.", 3, 10))
    );

    expect(mineSuggestions(history, noTemplates).map((s) => s.text)).toEqual([
      "Tack för ditt besked imorgon.",
      "Tack för ditt tålamod idag.",
    ]);
  });

  it("never measures a line of three words against anything", () => {
    // Three words in common out of four and three: 2·3/(4+3) ≈ 0.86, which
    // would be over the line - except the shorter line is too short to be
    // compared at all, where one word is most of the sentence.
    const history = historyOf(
      conversation("a", repeated("Tack för ditt tålamod.", 3, 0)),
      conversation("b", repeated("Tack för tålamod.", 3, 10))
    );

    expect(mineSuggestions(history, noTemplates).map((s) => s.text)).toEqual([
      "Tack för tålamod.",
      "Tack för ditt tålamod.",
    ]);
  });

  it("counts å, ä and ö as the letters they are", () => {
    // Three words of four in common: 2·3/(4+4) = 0.75, under the line - but
    // only because the vowels are still there. Take the ring and the dots off
    // and these are the same four words, and one of the two sentences would
    // stop being offered.
    const history = historyOf(
      conversation("a", repeated("Jag ska lösa det.", 3, 0)),
      conversation("b", repeated("Jag ska läsa det.", 3, 10))
    );

    expect(mineSuggestions(history, noTemplates).map((s) => s.text)).toEqual([
      "Jag ska läsa det.",
      "Jag ska lösa det.",
    ]);
  });

  it("measures a line against the line a cluster was founded on, and no other", () => {
    // Word for word, A and B share four of five, and so do B and C - but A and
    // C share only three. A is said most, so it founds the cluster. C is
    // measured against A alone, comes up short, and founds its own, even
    // though it would have matched B had it been asked.
    const history = historyOf(
      conversation("a", repeated("one two three four five", 4, 0), "se"),
      conversation("b", repeated("two three four five six", 3, 10), "en"),
      conversation("c", repeated("three four five six seven", 3, 20), "en")
    );

    const mined = mineSuggestions(history, noTemplates);
    expect(mined).toHaveLength(2);

    expect(mined[0].key).toBe("one two three four five");
    expect(mined[0].count).toBe(7);
    expect(mined[0].lang).toBe("se");
    expect(mined[0].variants.map((variant) => variant.key)).toEqual([
      "one two three four five",
      "two three four five six",
    ]);
    expect(mined[0].variants[1].lang).toBe("en");

    expect(mined[1].key).toBe("three four five six seven");
    expect(mined[1].count).toBe(3);
    expect(mined[1].variants).toHaveLength(1);
  });

  it("leads with the most repeated variant, and the most recent of a tie", () => {
    const history = historyOf(
      conversation("a", repeated("Vi hörs igen om en liten stund.", 3, 0)),
      conversation("b", repeated("Vi hörs igen om en stund.", 3, 10)),
      conversation("c", repeated("Vi hörs igen om en kort stund.", 2, 20))
    );

    const [suggestion] = mineSuggestions(history, noTemplates);
    expect(suggestion.count).toBe(8);
    // Tied on three with the first, and said more recently, so it leads - and
    // the newest of the three is still last, because it was said least.
    expect(suggestion.text).toBe("Vi hörs igen om en stund.");
    expect(suggestion.variants.map((variant) => variant.text)).toEqual([
      "Vi hörs igen om en stund.",
      "Vi hörs igen om en liten stund.",
      "Vi hörs igen om en kort stund.",
    ]);
    expect(suggestion.variants.map((variant) => variant.count)).toEqual([
      3, 3, 2,
    ]);
  });

  it("surfaces a cluster no one variant of which was said three times", () => {
    const biljetten = conversation(
      "a",
      repeated("Vill du att jag bokar om biljetten åt dig?", 2, 0)
    );
    const resan = conversation(
      "b",
      repeated("Vill du att jag bokar om resan åt dig?", 2, 10)
    );

    // Neither wording on its own is more than a coincidence.
    expect(mineSuggestions(historyOf(biljetten), noTemplates)).toEqual([]);
    expect(mineSuggestions(historyOf(resan), noTemplates)).toEqual([]);

    const mined = mineSuggestions(historyOf(biljetten, resan), noTemplates);
    expect(mined).toHaveLength(1);
    expect(mined[0].count).toBe(4);
    expect(mined[0].variants).toHaveLength(2);
  });

  it("sorts by the summed count, then by the most recent variant of a tie", () => {
    // Both clusters come to four. The first is led by an older line than the
    // second, and still goes first: what dates a cluster is the last time
    // anything in it was said.
    const history = historyOf(
      conversation("a", repeated("one two three four five", 3, 5)),
      conversation("b", repeated("two three four five six", 1, 50)),
      conversation("c", repeated("alfa beta gamma delta epsilon", 3, 40)),
      conversation("d", repeated("beta gamma delta epsilon zeta", 1, 43))
    );

    expect(mineSuggestions(history, noTemplates).map((s) => s.key)).toEqual([
      "one two three four five",
      "alfa beta gamma delta epsilon",
    ]);
  });

  it("falls silent when a template matches a variant it was not founded on", () => {
    const founder = "one two three four five six seven eight nine ten";
    const joiner = "one two three four five six seven eight nine eleven";
    const history = historyOf(
      conversation("a", repeated(founder, 4, 0)),
      conversation("b", repeated(joiner, 3, 10))
    );
    // Eight words of ten in common with the joiner, seven with the founder:
    // over the line for one, under it for the other.
    const mirror = mirrorOf({
      contentSE: "one two three four five six seven thirteen twelve eleven",
    });

    expect(mineSuggestions(history, mirror)).toEqual([]);

    // And the founder on its own that template does not reach.
    const founderOnly = historyOf(conversation("a", repeated(founder, 4, 0)));
    expect(mineSuggestions(founderOnly, mirror)).toHaveLength(1);
  });

  it("falls silent on a short line, which only an exact template can reach", () => {
    // Three words, so the loose comparison will not look at it at all - and a
    // line too short to be measured is a line nothing but its own text can
    // silence. This is the one path where saving a suggestion clears it from
    // the strip on the exact key and on nothing else.
    const history = historyOf(conversation("a", repeated("Tack för idag!", 3, 0)));

    const [suggestion] = mineSuggestions(history, noTemplates);
    expect(suggestion.text).toBe("Tack för idag!");
    expect(suggestion.count).toBe(3);
    expect(suggestion.variants).toHaveLength(1);

    const saved = mirrorOf({ contentSE: "  Tack för idag!  " });
    expect(mineSuggestions(history, saved)).toEqual([]);
  });

  it("leaves a cluster alone when the saved templates match none of it", () => {
    const history = historyOf(
      conversation("a", repeated("one two three four five", 4, 0)),
      conversation("b", repeated("two three four five six", 3, 10))
    );
    const mirror = mirrorOf({ contentSE: "Något helt annat om en annan sak." });

    const mined = mineSuggestions(history, mirror);
    expect(mined).toHaveLength(1);
    expect(mined[0].count).toBe(7);
  });
});

describe("promotionPrefill", () => {
  it("puts a Swedish line in the Swedish content, and nothing in the English", () => {
    expect(promotionPrefill("Hej på dig!", "se", "user-1")).toEqual({
      labelSE: "",
      contentSE: "Hej på dig!",
      labelEN: "",
      contentEN: "",
      visibility: "private",
      ownerId: "user-1",
      completeWhole: false,
      triggersSE: [],
      triggersEN: [],
    });
  });

  it("puts an English line in the English content", () => {
    const prefill = promotionPrefill("Hi there!", "en", "user-1");
    expect(prefill.contentEN).toBe("Hi there!");
    expect(prefill.contentSE).toBe("");
  });

  it("treats a conversation of unknown language as Swedish", () => {
    const prefill = promotionPrefill("Hej på dig!", undefined, "user-1");
    expect(prefill.contentSE).toBe("Hej på dig!");
    expect(prefill.contentEN).toBe("");
  });

  it("carries no id, so the modal saves it as a new template", () => {
    expect("id" in promotionPrefill("Hej!", "se", "user-1")).toBe(false);
  });
});

describe("promotionPrefill, reading the language off the line", () => {
  // The queue says where a chat was routed, not what was written in it.
  const ENGLISH = "Thank you for contacting SJ, have a nice day!";
  const SWEDISH = "Tack för att du kontaktade SJ, ha en fin dag!";

  it("puts an English reply from a Swedish queue in the English content", () => {
    const prefill = promotionPrefill(ENGLISH, "se", "user-1");
    expect(prefill.contentEN).toBe(ENGLISH);
    expect(prefill.contentSE).toBe("");
  });

  it("puts an English reply from a queue that never said in the English content", () => {
    const prefill = promotionPrefill(ENGLISH, undefined, "user-1");
    expect(prefill.contentEN).toBe(ENGLISH);
    expect(prefill.contentSE).toBe("");
  });

  it("puts a Swedish reply from an English queue in the Swedish content", () => {
    const prefill = promotionPrefill(SWEDISH, "en", "user-1");
    expect(prefill.contentSE).toBe(SWEDISH);
    expect(prefill.contentEN).toBe("");
  });

  it("falls back to the queue for a line that does not say", () => {
    expect(promotionPrefill("OK!", "en", "user-1").contentEN).toBe("OK!");
    expect(promotionPrefill("OK!", "se", "user-1").contentSE).toBe("OK!");
  });

  it("falls back to Swedish when neither the line nor the queue says", () => {
    const prefill = promotionPrefill("ABC1234", undefined, "user-1");
    expect(prefill.contentSE).toBe("ABC1234");
    expect(prefill.contentEN).toBe("");
  });

  it("routes a mined English line from Swedish and unreadable queues to English", () => {
    for (const lang of ["se", undefined] as const) {
      const history = historyOf(
        conversation("1", [agentSaid(ENGLISH, 1)], lang),
        conversation("2", [agentSaid(ENGLISH, 2)], lang),
        conversation("3", [agentSaid(ENGLISH, 3)], lang)
      );
      const [suggestion] = mineSuggestions(history, noTemplates);
      const prefill = promotionPrefill(suggestion.text, suggestion.lang, "user-1");
      expect(prefill.contentEN).toBe(ENGLISH);
      expect(prefill.contentSE).toBe("");
    }
  });
});

describe("mineSuggestions, the language of a line said in several chats", () => {
  it("goes with the language most of its chats were held in, not the latest", () => {
    const history = historyOf(
      conversation("en1", [agentSaid("Have a nice day!", 1)], "en"),
      conversation("en2", [agentSaid("Have a nice day!", 2)], "en"),
      conversation("se1", [agentSaid("Have a nice day!", 9)], "se")
    );

    const [suggestion] = mineSuggestions(history, noTemplates);
    expect(suggestion.count).toBe(3);
    expect(suggestion.lang).toBe("en");
    expect(suggestion.variants[0].lang).toBe("en");
  });

  it("does not let a later chat of unknown language erase a known one", () => {
    const history = historyOf(
      conversation("en1", [agentSaid("Have a nice day!", 1)], "en"),
      conversation("en2", [agentSaid("Have a nice day!", 2)], "en"),
      conversation("unk", [agentSaid("Have a nice day!", 9)])
    );

    const [suggestion] = mineSuggestions(history, noTemplates);
    expect(suggestion.lang).toBe("en");
    expect(suggestion.variants[0].lang).toBe("en");
    // The text shown is still the latest occurrence's.
    expect(suggestion.variants[0].ts).toBe(at(9));
  });

  it("breaks a tie on the latest chat whose language was known", () => {
    const history = historyOf(
      conversation("se1", [agentSaid("Okej, tack!", 1)], "se"),
      conversation("en1", [agentSaid("Okej, tack!", 5)], "en"),
      conversation("unk", [agentSaid("Okej, tack!", 9)])
    );

    expect(mineSuggestions(history, noTemplates)[0].lang).toBe("en");
  });

  it("knows no language when none of its chats did", () => {
    const history = historyOf(
      conversation("a", repeated("Okej, tack!", 3))
    );

    expect(mineSuggestions(history, noTemplates)[0].lang).toBeUndefined();
  });
});

describe("mineSuggestions, on suggestions already promoted", () => {
  it("falls silent for a promoted line even after its template was generalized", () => {
    const line = "Tack Anna, jag har nu bokat om din resa till 14:05.";
    const history = historyOf(conversation("a", repeated(line, 3), "se"));
    // What the agent saved no longer reads as the line it came from.
    const saved = mirrorOf({ contentSE: "Jag har nu bokat om din resa." });
    expect(mineSuggestions(history, saved)).toHaveLength(1);

    const promoted = new Set([normalizeKey(line)]);
    expect(mineSuggestions(history, saved, (key) => promoted.has(key))).toEqual([]);
  });

  it("falls silent for a short line with the name trimmed", () => {
    const line = "Ett ögonblick Anna!";
    const history = historyOf(conversation("a", repeated(line, 3), "se"));
    const saved = mirrorOf({ contentSE: "Ett ögonblick!" });

    const promoted = new Set([normalizeKey(line)]);
    expect(mineSuggestions(history, saved, (key) => promoted.has(key))).toEqual([]);
  });

  it("silences the whole cluster when any one of its wordings was promoted", () => {
    const history = historyOf(
      conversation("a", repeated("Jag kollar det åt dig, ett ögonblick.", 3, 0)),
      conversation("b", repeated("Jag kollar det åt dig, ett ögonblick!", 2, 10))
    );
    const [suggestion] = mineSuggestions(history, noTemplates);
    expect(suggestion.variants).toHaveLength(2);

    const promoted = suggestion.variants[1].key;
    expect(
      mineSuggestions(history, noTemplates, (key) => key === promoted)
    ).toEqual([]);
  });

  it("fills the strip from below when a promoted line leaves it", () => {
    // Eleven lines said three times each: one more than the strip holds.
    const lines = Array.from({ length: 11 }, (_, i) => "Rad nummer " + i + " här.");
    const history = historyOf(
      ...lines.map((line, i) => conversation("c" + i, repeated(line, 3, i * 5)))
    );
    const all = mineSuggestions(history, noTemplates);
    expect(all).toHaveLength(10);

    const gone = all[0].key;
    const after = mineSuggestions(history, noTemplates, (key) => key === gone);
    expect(after).toHaveLength(10);
    expect(after.map((s) => s.key)).not.toContain(gone);
  });
});

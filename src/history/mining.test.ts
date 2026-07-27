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

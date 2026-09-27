// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  deriveLang,
  parseRow,
  parseTsLabel,
  readActiveQueueLang,
  readContactNo,
  readInteractionQueue,
  readPanelQueue,
  readQueue,
} from "./parser";
import {
  AGENT_MULTILINE_ROW,
  BACKGROUND_TAB,
  BOT_ROW,
  CARD_ROW,
  CHAT_CARD,
  CUSTOMER_ROW,
  DEEP_NESTED_AGENT_ROW,
  DEEP_NESTED_CUSTOMER_ROW,
  EMAIL_CARD,
  EN_DISPOSITION_PANEL,
  EMPTY_TEXT_ROW,
  HEADER,
  IMPOSSIBLE_TS_ROW,
  INLINE_IMG_ROW,
  MESSAGE_LIST,
  NAMED_CUSTOMER_ROW,
  OUTER_WRAPPED_CUSTOMER_ROW,
  QUEUELESS_CHAT_CARD,
  QUICK_REPLY_ROW,
  RELATIVE_TS_ROW,
  RENAMED_HASH_ROW,
  SECOND_CHAT_CARD,
  SELECTED_CHAT_CARD,
  SELECTED_TAB,
  SERVICE_ROW,
  SYSTEM_BEGIN_ROW,
  SYSTEM_HANDOFF_ROW,
  TOOLTIPLESS_ROW,
  TRANSCRIPT_PANEL,
  dispositionBlock,
} from "./fixtures";

// Every case below runs on the real workspace markup in `fixtures.ts` - the
// parser is only worth anything if it survives what CXone actually renders.

/** The single element a row fixture is. */
const rowOf = (html: string): Element => {
  const host = document.createElement("div");
  host.innerHTML = html;
  const row = host.firstElementChild;
  if (!row) throw new Error("fixture rendered no element");
  return row;
};

/** A page fragment the context readers can be pointed at. */
const rootOf = (...html: string[]): Element => {
  const host = document.createElement("div");
  host.innerHTML = html.join("\n");
  return host;
};

/**
 * The local wall clock a parsed timestamp reads as, so an expectation states
 * the time it means rather than restating the parser's own arithmetic.
 */
const clockOf = (ms: number | null): number[] => {
  const at = new Date(ms ?? NaN);
  return [
    at.getFullYear(),
    at.getMonth() + 1,
    at.getDate(),
    at.getHours(),
    at.getMinutes(),
  ];
};

describe("parseRow", () => {
  it("reads a customer message", () => {
    const row = parseRow(rowOf(CUSTOMER_ROW));
    expect(row).toEqual({
      direction: "customer",
      senderName: "",
      text: "Can I speak to a person?",
      rawTsLabel: "07/26/26 8:44 AM",
      parsedTs: expect.any(Number),
    });
    expect(clockOf(row?.parsedTs ?? null)).toEqual([2026, 7, 26, 8, 44]);
  });

  it("reads a bot message as coming from our side of the chat", () => {
    // Blank sender, but the delivered checkmark makes it outbound.
    expect(parseRow(rowOf(BOT_ROW))).toEqual({
      direction: "agent",
      senderName: "",
      text: "What can I help you with?",
      rawTsLabel: "07/26/26 8:43 AM",
      parsedTs: expect.any(Number),
    });
  });

  it("keeps the newline in a message the agent typed across two lines", () => {
    expect(parseRow(rowOf(AGENT_MULTILINE_ROW))).toEqual({
      direction: "agent",
      senderName: "Daniel Klemetti",
      text: "Hello, you are chatting with Daniel.\nDo you have a booking number I can look at?",
      rawTsLabel: "07/26/26 8:51 AM",
      parsedTs: expect.any(Number),
    });
  });

  it("trims the trailing space off a service sender name", () => {
    const row = parseRow(rowOf(SERVICE_ROW));
    expect(row?.senderName).toBe("Satisfaction Survey Service");
    expect(row?.direction).toBe("agent");
    expect(row?.text).toBe(
      "Thank you for contacting us! Please answer five short questions about today’s service. [https://ahoylink.com/5x7Vw2jNjR](https://ahoylink.com/5x7Vw2jNjR)"
    );
  });

  it("trims the edges of a customer name without touching its inside", () => {
    const row = parseRow(rowOf(NAMED_CUSTOMER_ROW));
    expect(row?.senderName).toBe("Anna  Lindqvist");
    expect(row?.direction).toBe("customer");
    expect(row?.text).toBe("My booking is W7HGT2QP.");
  });

  it("reads the marker that opens the conversation", () => {
    expect(parseRow(rowOf(SYSTEM_BEGIN_ROW))).toEqual({
      direction: "customer",
      senderName: "",
      text: "__Begin Livechat Conversation__",
      rawTsLabel: "07/26/26 8:42 AM",
      parsedTs: expect.any(Number),
    });
  });

  it("reads the marker that hands the chat to a human", () => {
    expect(parseRow(rowOf(SYSTEM_HANDOFF_ROW))).toEqual({
      direction: "agent",
      senderName: "",
      text: "<internal message: agent mode>",
      rawTsLabel: "07/26/26 8:44 AM",
      parsedTs: expect.any(Number),
    });
  });

  it("drops a link-preview card row", () => {
    expect(parseRow(rowOf(CARD_ROW))).toBeNull();
  });

  it("keeps a row whose body holds an inline graphic beside real text", () => {
    // What is dropped is a body that is a card and nothing else. An emoji
    // rendered as an svg carries the same role the card's media area does, and
    // the sentence next to it is the message.
    expect(parseRow(rowOf(INLINE_IMG_ROW))).toEqual({
      direction: "customer",
      senderName: "",
      text: "That worked, thank you!",
      rawTsLabel: "07/26/26 8:44 AM",
      parsedTs: expect.any(Number),
    });
  });

  it("drops a row whose body rendered nothing but whitespace", () => {
    expect(parseRow(rowOf(EMPTY_TEXT_ROW))).toBeNull();
  });

  it("keeps a row whose timestamp label is not a clock reading", () => {
    expect(parseRow(rowOf(RELATIVE_TS_ROW))).toMatchObject({
      text: "Can I speak to a person?",
      rawTsLabel: "18 minutes ago",
      parsedTs: null,
    });
  });

  it("refuses a clock reading that is not a real date", () => {
    expect(parseRow(rowOf(IMPOSSIBLE_TS_ROW))).toMatchObject({
      rawTsLabel: "13/45/26 99:99 AM",
      parsedTs: null,
    });
  });

  it("still reads direction and text when there is no tooltip at all", () => {
    const row = parseRow(rowOf(TOOLTIPLESS_ROW));
    expect(row).toEqual({
      direction: "agent",
      senderName: "Daniel Klemetti",
      text: "Let me have a look at that.",
      parsedTs: null,
    });
    expect(row && "rawTsLabel" in row).toBe(false);
  });

  it("does not mistake the tag popover's icon for the delivered checkmark", () => {
    // The customer row carries an svg of its own inside `.placeIcontoRight`.
    expect(parseRow(rowOf(CUSTOMER_ROW))?.direction).toBe("customer");
  });

  it("reads a row whose build hashes were all renamed", () => {
    expect(parseRow(rowOf(RENAMED_HASH_ROW))).toEqual(
      parseRow(rowOf(AGENT_MULTILINE_ROW))
    );
  });

  it("finds the row from the wrappers the message list puts around it", () => {
    expect(parseRow(rowOf(OUTER_WRAPPED_CUSTOMER_ROW))).toEqual(
      parseRow(rowOf(CUSTOMER_ROW))
    );
  });

  it("refuses a list of rows", () => {
    expect(parseRow(rowOf(MESSAGE_LIST))).toBeNull();
  });

  it("refuses an element that is not a row", () => {
    expect(parseRow(document.createElement("div"))).toBeNull();
  });
});

describe("parseTsLabel", () => {
  it("reads the two-digit year as this century", () => {
    expect(clockOf(parseTsLabel("01/02/26 3:04 PM"))).toEqual([2026, 1, 2, 15, 4]);
  });

  it("reads noon and midnight the way a 12-hour clock means them", () => {
    expect(clockOf(parseTsLabel("07/26/26 12:00 AM"))).toEqual([2026, 7, 26, 0, 0]);
    expect(clockOf(parseTsLabel("07/26/26 12:30 PM"))).toEqual([2026, 7, 26, 12, 30]);
  });

  it("refuses anything that is not the workspace's clock format", () => {
    expect(parseTsLabel("18 minutes ago")).toBeNull();
    expect(parseTsLabel("2026-07-26 08:44")).toBeNull();
    expect(parseTsLabel("07/26/26 8:44")).toBeNull();
    expect(parseTsLabel("")).toBeNull();
  });

  it("refuses a reading no calendar or clock could produce", () => {
    expect(parseTsLabel("13/26/26 8:44 AM")).toBeNull();
    expect(parseTsLabel("07/32/26 8:44 AM")).toBeNull();
    expect(parseTsLabel("07/00/26 8:44 AM")).toBeNull();
    expect(parseTsLabel("07/26/26 13:44 PM")).toBeNull();
    expect(parseTsLabel("07/26/26 8:60 AM")).toBeNull();
  });

  it("refuses a day the month does not have", () => {
    // February rolls over into March rather than refusing itself.
    expect(parseTsLabel("02/30/26 8:44 AM")).toBeNull();
    expect(clockOf(parseTsLabel("02/28/26 8:44 AM"))).toEqual([2026, 2, 28, 8, 44]);
  });
});

describe("readContactNo", () => {
  it("reads the number the interaction header renders", () => {
    expect(readContactNo(rootOf(HEADER))).toBe("709359278306");
  });

  it("falls back to the tab id, and not to the tab panel's", () => {
    expect(readContactNo(rootOf(SELECTED_TAB))).toBe("709359278306");
  });

  it("prefers the tab of the interaction on screen", () => {
    expect(readContactNo(rootOf(BACKGROUND_TAB, SELECTED_TAB))).toBe("709359278306");
  });

  it("takes the only tab there is when none is marked selected", () => {
    expect(readContactNo(rootOf(BACKGROUND_TAB))).toBe("111111111111");
  });

  it("believes the header over a tab that says otherwise", () => {
    expect(readContactNo(rootOf(BACKGROUND_TAB, HEADER))).toBe("709359278306");
  });

  it("answers with nothing when the page carries neither", () => {
    expect(readContactNo(rootOf(MESSAGE_LIST))).toBeNull();
  });
});

describe("readQueue", () => {
  it("reads the queue off the only webchat in the rail", () => {
    expect(readQueue(rootOf(CHAT_CARD, EMAIL_CARD))).toBe("SJ_CI_EN_App");
  });

  it("prefers the card marked as the interaction on screen", () => {
    expect(readQueue(rootOf(CHAT_CARD, SELECTED_CHAT_CARD))).toBe("SJ_CI_SE_App");
  });

  it("refuses to guess between two webchats", () => {
    expect(readQueue(rootOf(CHAT_CARD, SECOND_CHAT_CARD))).toBe("");
  });

  it("answers with nothing when the rail holds no webchat", () => {
    expect(readQueue(rootOf(EMAIL_CARD))).toBe("");
    expect(readQueue(rootOf(MESSAGE_LIST))).toBe("");
  });

  it("answers with nothing when the card rendered without its queue", () => {
    expect(readQueue(rootOf(QUEUELESS_CHAT_CARD))).toBe("");
  });

  it("does not read the transcript panel as a card in the rail", () => {
    // Its data-testid starts with `interaction-` as well.
    expect(readQueue(rootOf(TRANSCRIPT_PANEL))).toBe("");
    expect(readQueue(rootOf(TRANSCRIPT_PANEL, CHAT_CARD))).toBe("SJ_CI_EN_App");
  });
});

/** The transcript panel inside a fragment, as the observer would hold it. */
const panelIn = (root: Element): Element => {
  const panel = root.querySelector("#interaction-space");
  if (!panel) throw new Error("fixture rendered no transcript panel");
  return panel;
};

describe("readPanelQueue", () => {
  it("reads the queue off the disposition block inside the interaction", () => {
    expect(readPanelQueue(panelIn(rootOf(EN_DISPOSITION_PANEL)))).toBe("SJ_CI_EN_App");
  });

  it("answers with nothing when the interaction has not rendered one", () => {
    expect(readPanelQueue(panelIn(rootOf(TRANSCRIPT_PANEL)))).toBe("");
  });

  it("reads the workspace tab panel the transcript sits in, and nothing wider", () => {
    const root = rootOf(
      CHAT_CARD,
      `<div id="elevated-tab-panel-709359278306" role="tabpanel">
        ${dispositionBlock("SJ_CI_SE_App")}
        ${TRANSCRIPT_PANEL}
      </div>`
    );
    expect(readPanelQueue(panelIn(root))).toBe("SJ_CI_SE_App");
    // Outside a tab panel, the rail card beside it is not the interaction's own.
    expect(readPanelQueue(panelIn(rootOf(CHAT_CARD, TRANSCRIPT_PANEL)))).toBe("");
  });

  it("never reads a rail card, even one inside its scope", () => {
    const panel = panelIn(
      rootOf(TRANSCRIPT_PANEL.replace(HEADER, `${HEADER}\n${SECOND_CHAT_CARD}`))
    );
    expect(readPanelQueue(panel)).toBe("");
  });

  it("refuses to choose between two queues in the same interaction", () => {
    const panel = panelIn(
      rootOf(
        EN_DISPOSITION_PANEL.replace(HEADER, `${HEADER}\n${dispositionBlock("SJ_CI_SE_App")}`)
      )
    );
    expect(readPanelQueue(panel)).toBe("");
  });

  it("reads aria-labels only, never what somebody typed into the chat", () => {
    const typed = CUSTOMER_ROW.replace("Can I speak to a person?", "SJ_CI_EN_App");
    const panel = panelIn(rootOf(TRANSCRIPT_PANEL.replace(HEADER, `${HEADER}\n${typed}`)));
    expect(readPanelQueue(panel)).toBe("");
  });
});

describe("readInteractionQueue", () => {
  // gap-3 / promotion-3: CXone was never seen to mark the rail card of the
  // interaction on screen, so with two webchats assigned the rail says nothing
  // and every conversation used to be filed with no queue and no language.
  it("reads the viewed chat's queue with a second webchat in the rail and no card marked", () => {
    const root = rootOf(CHAT_CARD, SECOND_CHAT_CARD, SELECTED_TAB, EN_DISPOSITION_PANEL);
    expect(readInteractionQueue(root)).toEqual({ queue: "SJ_CI_EN_App", source: "panel" });
    expect(deriveLang(readInteractionQueue(root).queue)).toBe("en");
  });

  it("believes the panel over a rail card marked for another interaction", () => {
    const root = rootOf(CHAT_CARD, SELECTED_CHAT_CARD, EN_DISPOSITION_PANEL);
    expect(readInteractionQueue(root)).toEqual({ queue: "SJ_CI_EN_App", source: "panel" });
  });

  it("reads the panel it is handed rather than looking one up", () => {
    const detached = panelIn(rootOf(EN_DISPOSITION_PANEL));
    const page = rootOf(CHAT_CARD, SECOND_CHAT_CARD);
    expect(readInteractionQueue(page, detached).queue).toBe("SJ_CI_EN_App");
  });

  it("falls back to the rail when the panel does not say", () => {
    expect(readInteractionQueue(rootOf(CHAT_CARD, SELECTED_CHAT_CARD, TRANSCRIPT_PANEL))).toEqual({
      queue: "SJ_CI_SE_App",
      source: "rail",
    });
    expect(readInteractionQueue(rootOf(CHAT_CARD, EMAIL_CARD, TRANSCRIPT_PANEL))).toEqual({
      queue: "SJ_CI_EN_App",
      source: "rail",
    });
    expect(readInteractionQueue(rootOf(CHAT_CARD, SECOND_CHAT_CARD, TRANSCRIPT_PANEL))).toEqual({
      queue: "",
      source: "rail",
    });
  });
});

describe("readActiveQueueLang", () => {
  it("answers for the interaction on screen", () => {
    expect(readActiveQueueLang(rootOf(CHAT_CARD, SECOND_CHAT_CARD, EN_DISPOSITION_PANEL))).toBe(
      "en"
    );
    expect(readActiveQueueLang(rootOf(SECOND_CHAT_CARD, EMAIL_CARD, TRANSCRIPT_PANEL))).toBe("se");
  });

  it("says it does not know rather than guessing", () => {
    expect(readActiveQueueLang(rootOf(CHAT_CARD, SECOND_CHAT_CARD, TRANSCRIPT_PANEL))).toBeUndefined();
    expect(readActiveQueueLang(rootOf(EMAIL_CARD))).toBeUndefined();
    expect(readActiveQueueLang(rootOf())).toBeUndefined();
  });
});

describe("parseRow across workspace nestings", () => {
  // The 2026-07-27 release moved the message text one level above the sender
  // block. Reading it by depth found nothing and dropped every row on the page
  // in silence; these hold the parser to finding the row by walking instead.
  it("reads a customer message in the deeper nesting", () => {
    const row = parseRow(rowOf(DEEP_NESTED_CUSTOMER_ROW));
    expect(row).toEqual({
      direction: "customer",
      senderName: "Jeannette",
      text: "jag är priomedlem hur registrerar jag det",
      parsedTs: new Date(2026, 6, 27, 7, 57).getTime(),
      rawTsLabel: "07/27/26 7:57 AM",
    });
  });

  it("reads the agent's own message in the deeper nesting", () => {
    const row = parseRow(rowOf(DEEP_NESTED_AGENT_ROW));
    expect(row?.direction).toBe("agent");
    expect(row?.senderName).toBe("Daniel Klemetti");
    expect(row?.text).toBe(
      "Hejsan du chattar med Daniel.\nOm du är inloggad så kan du klicka på din profil."
    );
  });

  it("reads the same row whichever wrapper the observer hands over", () => {
    const outer = parseRow(rowOf(DEEP_NESTED_CUSTOMER_ROW));
    const inner = parseRow(
      rowOf(DEEP_NESTED_CUSTOMER_ROW).querySelector(".placeIcontoRight")!
        .parentElement!
    );
    expect(inner).toEqual(outer);
  });

  it("drops a quick-reply widget instead of storing its buttons as a message", () => {
    expect(parseRow(rowOf(QUICK_REPLY_ROW))).toBeNull();
  });
});

describe("deriveLang", () => {
  it("reads the language segment SJ puts in a queue name", () => {
    expect(deriveLang("SJ_CI_EN_App")).toBe("en");
    expect(deriveLang("SJ_CI_SE_App")).toBe("se");
  });

  it("stays out of it when the queue name says nothing about language", () => {
    expect(deriveLang("SJ_EI_EVF_Merkostnad")).toBeUndefined();
    expect(deriveLang("")).toBeUndefined();
  });

  it("only accepts the segment as SJ writes it", () => {
    expect(deriveLang("sj_ci_en_app")).toBeUndefined();
    expect(deriveLang("SJ_CI_ENGLISH_App")).toBeUndefined();
  });
});

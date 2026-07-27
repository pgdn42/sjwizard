import { describe, expect, it } from "vitest";
import type {
  ChatHistoryConversation,
  ChatHistoryMessage,
} from "../content/capture/types";
import {
  bubbleLabel,
  chipFor,
  conversationTitle,
  formatBubbleTime,
  previewLine,
  sortConversations,
  sortMessages,
  spansMultipleDays,
  timeRange,
} from "./view";

// Every timestamp below is built from local calendar parts rather than an epoch
// literal, so the expected "08:44" is 08:44 wherever this suite runs. That is
// the point of the helpers being locale-stable in the first place: the page
// shows the clock the agent's machine shows, in one fixed format.
const at = (
  hours: number,
  minutes: number,
  day = 27,
  month = 6 // July
): number => new Date(2026, month, day, hours, minutes).getTime();

function message(
  overrides: Partial<ChatHistoryMessage> = {}
): ChatHistoryMessage {
  return {
    id: "m1",
    direction: "customer",
    senderName: "Alex",
    text: "Hello",
    ts: at(8, 44),
    ...overrides,
  };
}

function conversation(
  overrides: Partial<ChatHistoryConversation> = {}
): ChatHistoryConversation {
  return {
    contactNo: "709359278306",
    queue: "SJ_CI_EN_App",
    lang: "en",
    firstSeenAt: at(8, 40),
    lastSeenAt: at(9, 10),
    messages: [],
    ...overrides,
  };
}

describe("sortConversations", () => {
  it("puts the most recently seen conversation first", () => {
    const older = conversation({ contactNo: "1", lastSeenAt: at(8, 0) });
    const newer = conversation({ contactNo: "2", lastSeenAt: at(9, 30) });

    expect(sortConversations([older, newer]).map((c) => c.contactNo)).toEqual([
      "2",
      "1",
    ]);
  });

  it("keeps conversations seen at the same moment in their given order", () => {
    const first = conversation({ contactNo: "1", lastSeenAt: at(9, 0) });
    const second = conversation({ contactNo: "2", lastSeenAt: at(9, 0) });

    expect(
      sortConversations([first, second]).map((c) => c.contactNo)
    ).toEqual(["1", "2"]);
  });

  it("leaves the array it was given alone", () => {
    const input = [
      conversation({ contactNo: "1", lastSeenAt: at(8, 0) }),
      conversation({ contactNo: "2", lastSeenAt: at(9, 30) }),
    ];

    sortConversations(input);

    expect(input.map((c) => c.contactNo)).toEqual(["1", "2"]);
  });
});

describe("sortMessages", () => {
  it("reads oldest first", () => {
    const later = message({ id: "b", ts: at(9, 5) });
    const earlier = message({ id: "a", ts: at(8, 44) });

    expect(sortMessages([later, earlier]).map((m) => m.id)).toEqual(["a", "b"]);
  });

  it("keeps messages sharing a timestamp in capture order", () => {
    // Rows whose tooltip only resolves to the minute share a ts constantly, and
    // the order the store appended them in is the order the page rendered them.
    const first = message({ id: "a", ts: at(8, 44) });
    const second = message({ id: "b", ts: at(8, 44) });
    const third = message({ id: "c", ts: at(8, 44) });

    expect(sortMessages([first, second, third]).map((m) => m.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("leaves the array it was given alone", () => {
    const input = [
      message({ id: "b", ts: at(9, 5) }),
      message({ id: "a", ts: at(8, 44) }),
    ];

    sortMessages(input);

    expect(input.map((m) => m.id)).toEqual(["b", "a"]);
  });
});

describe("conversationTitle", () => {
  it("shows a contact number as the page writes it", () => {
    expect(conversationTitle("709359278306")).toBe("#709359278306");
  });

  it("names a synthetic key for what it is", () => {
    // The store files a conversation whose number had not rendered yet under a
    // hash. That hash means nothing to an agent, so it is never shown.
    expect(conversationTitle("synthetic:1r9wi7g")).toBe("Unknown contact");
  });

  it("only treats the prefix as synthetic at the start", () => {
    expect(conversationTitle("70935synthetic:9")).toBe("#70935synthetic:9");
  });

  it("falls back for a key that is not there at all", () => {
    expect(conversationTitle("")).toBe("Unknown contact");
  });
});

describe("chipFor", () => {
  it("shows the queue and its language", () => {
    expect(chipFor(conversation({ queue: "SJ_CI_EN_App", lang: "en" }))).toEqual(
      ["SJ_CI_EN_App", "EN"]
    );
  });

  it("shows a queue whose name does not say the language", () => {
    expect(
      chipFor(conversation({ queue: "SJ_CI_Overflow", lang: undefined }))
    ).toEqual(["SJ_CI_Overflow"]);
  });

  it("shows nothing for a conversation whose rail was never readable", () => {
    expect(chipFor(conversation({ queue: "", lang: undefined }))).toEqual([]);
  });

  it("treats a blank queue name as no queue", () => {
    expect(chipFor(conversation({ queue: "  ", lang: undefined }))).toEqual([]);
  });
});

describe("timeRange", () => {
  it("reads from the first message to the last", () => {
    expect(
      timeRange([
        message({ ts: at(8, 44) }),
        message({ ts: at(9, 5) }),
        message({ ts: at(9, 12) }),
      ])
    ).toBe("08:44–09:12");
  });

  it("finds the ends whatever order the messages arrive in", () => {
    expect(
      timeRange([
        message({ ts: at(9, 12) }),
        message({ ts: at(8, 44) }),
        message({ ts: at(9, 5) }),
      ])
    ).toBe("08:44–09:12");
  });

  it("stays on a 24-hour clock and pads both fields", () => {
    expect(timeRange([message({ ts: at(9, 5) }), message({ ts: at(17, 5) })])).toBe(
      "09:05–17:05"
    );
  });

  it("dates both ends once the conversation crosses midnight", () => {
    // Undated, this reads as a chat that ran backwards.
    expect(
      timeRange([message({ ts: at(23, 59, 27) }), message({ ts: at(0, 3, 28) })])
    ).toBe("27 Jul 23:59–28 Jul 00:03");
  });

  it("says nothing about a conversation with no messages", () => {
    expect(timeRange([])).toBe("");
  });
});

describe("previewLine", () => {
  it("shows what the customer said first", () => {
    expect(
      previewLine([
        message({ direction: "agent", text: "Hi, how can I help?", ts: at(8, 40) }),
        message({ direction: "customer", text: "My train is late", ts: at(8, 44) }),
        message({ direction: "customer", text: "By 40 minutes", ts: at(8, 45) }),
      ])
    ).toBe("My train is late");
  });

  it("prefers the earliest customer line, not the earliest listed", () => {
    expect(
      previewLine([
        message({ direction: "customer", text: "And the seat too", ts: at(8, 50) }),
        message({ direction: "customer", text: "My train is late", ts: at(8, 44) }),
      ])
    ).toBe("My train is late");
  });

  it("falls back to any line when the customer has not written yet", () => {
    expect(
      previewLine([
        message({ direction: "agent", senderName: "", text: "You are number 4 in the queue" }),
      ])
    ).toBe("You are number 4 in the queue");
  });

  it("flattens a multiline message onto one line", () => {
    expect(
      previewLine([message({ text: "Hi\n\nMy train SJ 425 was\tcancelled" })])
    ).toBe("Hi My train SJ 425 was cancelled");
  });

  it("says nothing about a conversation with no messages", () => {
    expect(previewLine([])).toBe("");
  });
});

describe("bubbleLabel", () => {
  it("shows whoever the page named", () => {
    expect(bubbleLabel(message({ senderName: "Daniel" }))).toBe("Daniel");
  });

  it("calls a nameless agent-side row Bot", () => {
    // Queue positions and greetings arrive on our side with no sender at all.
    expect(bubbleLabel(message({ direction: "agent", senderName: "" }))).toBe(
      "Bot"
    );
  });

  it("leaves a nameless customer row unlabelled", () => {
    expect(bubbleLabel(message({ direction: "customer", senderName: "" }))).toBe(
      ""
    );
  });

  it("treats a whitespace-only name as no name", () => {
    expect(bubbleLabel(message({ direction: "agent", senderName: "  " }))).toBe(
      "Bot"
    );
  });
});

describe("spansMultipleDays", () => {
  it("is false while a conversation stays inside one day", () => {
    expect(
      spansMultipleDays([message({ ts: at(8, 44) }), message({ ts: at(23, 59) })])
    ).toBe(false);
  });

  it("is true once a conversation crosses midnight", () => {
    expect(
      spansMultipleDays([
        message({ ts: at(23, 59, 27) }),
        message({ ts: at(0, 3, 28) }),
      ])
    ).toBe(true);
  });

  it("is false for a conversation with nothing to span", () => {
    expect(spansMultipleDays([])).toBe(false);
    expect(spansMultipleDays([message()])).toBe(false);
  });
});

describe("formatBubbleTime", () => {
  it("shows the clock time inside a single-day conversation", () => {
    expect(formatBubbleTime(at(8, 44), false)).toBe("08:44");
  });

  it("dates every bubble once the conversation spans days", () => {
    expect(formatBubbleTime(at(8, 44), true)).toBe("27 Jul 08:44");
  });

  it("writes the day without padding it", () => {
    expect(formatBubbleTime(at(23, 59, 7, 0), true)).toBe("7 Jan 23:59");
  });
});

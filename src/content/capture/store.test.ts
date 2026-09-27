import { describe, expect, it, vi } from "vitest";
import type { ChatHistoryConversation, ChatHistoryStore, ParsedRow } from "./types";
import type { CaptureContext, HistoryArea } from "./store";
import { createHistoryStore, historyArea } from "./store";
import { hash } from "./hash";

// No DOM anywhere in here: the store is storage and arithmetic, and the fake
// area below is the only thing standing in for chrome.storage.local.
//
// Every case drives the store through its own two calls and then reads the
// result back out of the fake's cells - which is the same payload the panel
// will later read out of chrome.storage.local, so the assertions are about the
// contract rather than about the module's insides.

/** The key the store owns. Spelled out here so a rename has to be deliberate. */
const KEY = "sjw:chatHistory";

const CONTACT = "709359278306";
const QUEUE = "SJ_CI_EN_App";

/** A fixed capture time, so nothing in here reads the wall clock. */
const NOW = Date.UTC(2026, 6, 26, 9, 0, 0);

const EIGHT_HOURS = 8 * 60 * 60 * 1000;

/**
 * A `HistoryArea` backed by one plain object, with both halves spied on. It is
 * keyed by whatever key the store asks for rather than by a constant of its
 * own, so the key above is the only place the tests state it.
 *
 * It clones on the way out for the same reason the real fallback area does:
 * chrome hands back a fresh graph on every read, and a fake that handed back
 * the one it is holding would pass a store that edits what it has not written.
 */
const fakeArea = (stored?: unknown) => {
  const cells: { [key: string]: unknown } = {};
  if (stored !== undefined) cells[KEY] = stored;
  return {
    cells,
    get: vi.fn(async (key: string): Promise<unknown> => ({
      [key]: structuredClone(cells[key]),
    })),
    set: vi.fn(async (items: { [key: string]: unknown }): Promise<void> => {
      Object.assign(cells, items);
    }),
  };
};

type FakeArea = ReturnType<typeof fakeArea>;

/**
 * Makes the fake's read take a turn to come back: the value is taken now and
 * handed over later, the way a real one crosses to the browser process and
 * back. That gap is the whole race - a second reader that starts inside it
 * never sees the first one's write, and writes its own view over the top.
 */
const slowRead = (area: FakeArea) => {
  area.get.mockImplementation(async (key: string) => {
    const snapshot = structuredClone(area.cells[key]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    return { [key]: snapshot };
  });
};

/** What an area is holding under the store's key, typed. */
const readBack = async (area: HistoryArea): Promise<ChatHistoryStore> =>
  ((await area.get(KEY)) as { [name: string]: ChatHistoryStore })[KEY];

const ctx = (over: Partial<CaptureContext> = {}): CaptureContext => ({
  contactNo: CONTACT,
  queue: QUEUE,
  captureNow: NOW,
  ...over,
});

const row = (over: Partial<ParsedRow> = {}): ParsedRow => ({
  direction: "customer",
  senderName: "",
  text: "Hello",
  parsedTs: null,
  ...over,
});

/**
 * A stored conversation this build can read, filed under "kept-alone". The
 * neighbour in the cases about entries it cannot read.
 */
const kept = (): ChatHistoryConversation => ({
  contactNo: "kept-alone",
  queue: QUEUE,
  lang: "en",
  firstSeenAt: NOW,
  lastSeenAt: NOW,
  messages: [
    { id: "m1", direction: "customer", senderName: "", text: "still here", ts: NOW },
  ],
});

const storedStore = (area: FakeArea) => area.cells[KEY] as ChatHistoryStore | undefined;

const conversationsOf = (area: FakeArea) => storedStore(area)?.conversations ?? {};

/** The conversation filed under `key`, or a failure that says it is missing. */
const conversationOf = (area: FakeArea, key = CONTACT): ChatHistoryConversation => {
  const conversation = conversationsOf(area)[key];
  if (!conversation) throw new Error(`no conversation stored under "${key}"`);
  return conversation;
};

const textsOf = (area: FakeArea, key = CONTACT) =>
  conversationOf(area, key).messages.map((message) => message.text);

/** Keeps a warning out of the test output while it is being asserted on. */
const mutedWarn = () => vi.spyOn(console, "warn").mockImplementation(() => {});

describe("ingestBatch", () => {
  it("files a batch under the contact number, as the page rendered it", async () => {
    const area = fakeArea();
    await createHistoryStore(area).ingestBatch(ctx(), [
      row({
        direction: "agent",
        senderName: "Daniel Klemetti",
        text: "Hello, you are chatting with Daniel.\nHow can I help?",
        rawTsLabel: "07/26/26 8:51 AM",
        parsedTs: NOW - 60_000,
      }),
    ]);

    expect(storedStore(area)?.version).toBe(1);
    expect(conversationOf(area)).toMatchObject({
      contactNo: CONTACT,
      queue: QUEUE,
      lang: "en",
      firstSeenAt: NOW,
      lastSeenAt: NOW,
    });
    expect(conversationOf(area).messages).toEqual([
      {
        id: expect.any(String),
        direction: "agent",
        senderName: "Daniel Klemetti",
        text: "Hello, you are chatting with Daniel.\nHow can I help?",
        ts: NOW - 60_000,
        rawTsLabel: "07/26/26 8:51 AM",
      },
    ]);
  });

  it("does not touch storage at all for an empty batch", async () => {
    const area = fakeArea();
    await createHistoryStore(area).ingestBatch(ctx(), []);
    expect(area.get).not.toHaveBeenCalled();
    expect(area.set).not.toHaveBeenCalled();
  });

  it("reads once and writes once per batch, however many rows it holds", async () => {
    const area = fakeArea();
    await createHistoryStore(area).ingestBatch(ctx(), [
      row({ text: "one" }),
      row({ text: "two" }),
      row({ text: "three" }),
    ]);
    expect(area.get).toHaveBeenCalledTimes(1);
    expect(area.set).toHaveBeenCalledTimes(1);
    expect(area.set).toHaveBeenCalledWith({ [KEY]: expect.anything() });
  });

  it("skips rows it already stored when the same batch is replayed", async () => {
    const area = fakeArea();
    const store = createHistoryStore(area);
    const rows = [
      row({ text: "one", rawTsLabel: "07/26/26 8:44 AM" }),
      row({ text: "two", rawTsLabel: "07/26/26 8:45 AM" }),
    ];

    await store.ingestBatch(ctx(), rows);
    await store.ingestBatch(ctx({ captureNow: NOW + 1000 }), [...rows]);

    expect(textsOf(area)).toEqual(["one", "two"]);
    // The replay still says the conversation is alive, without re-dating it.
    expect(conversationOf(area).firstSeenAt).toBe(NOW);
    expect(conversationOf(area).lastSeenAt).toBe(NOW + 1000);
  });

  it("collapses two identical rows that rendered no timestamp at all", async () => {
    const area = fakeArea();
    await createHistoryStore(area).ingestBatch(ctx(), [
      row({ text: "Tack!" }),
      row({ text: "Tack!" }),
    ]);
    expect(textsOf(area)).toEqual(["Tack!"]);
  });

  it("keeps two identical texts apart when the page timestamped them apart", async () => {
    const area = fakeArea();
    await createHistoryStore(area).ingestBatch(ctx(), [
      row({ text: "Tack!", rawTsLabel: "07/26/26 8:44 AM" }),
      row({ text: "Tack!", rawTsLabel: "07/26/26 8:52 AM" }),
    ]);
    expect(textsOf(area)).toEqual(["Tack!", "Tack!"]);
  });

  it("appends rows in the order the batch had them", async () => {
    const area = fakeArea();
    const store = createHistoryStore(area);
    await store.ingestBatch(ctx(), [row({ text: "one" }), row({ text: "two" })]);
    await store.ingestBatch(ctx({ captureNow: NOW + 1000 }), [
      row({ text: "one" }),
      row({ text: "two" }),
      row({ text: "three" }),
    ]);
    expect(textsOf(area)).toEqual(["one", "two", "three"]);
  });

  it("upgrades a stored row to the agent when it comes back outbound", async () => {
    const area = fakeArea();
    const store = createHistoryStore(area);
    const sent = { text: "Ett ögonblick!", rawTsLabel: "07/26/26 8:44 AM" };

    // The composer's own row lands before the delivered checkmark renders.
    await store.ingestBatch(ctx(), [row({ ...sent, direction: "customer" })]);
    await store.ingestBatch(ctx({ captureNow: NOW + 2000 }), [
      row({ ...sent, direction: "agent", senderName: "Daniel", parsedTs: NOW + 2000 }),
    ]);

    expect(conversationOf(area).messages).toEqual([
      {
        id: expect.any(String),
        direction: "agent",
        // Only the direction moves: the rest of the stored row is left alone.
        senderName: "",
        text: "Ett ögonblick!",
        ts: NOW,
        rawTsLabel: "07/26/26 8:44 AM",
      },
    ]);
  });

  it("never downgrades a stored agent row back to the customer", async () => {
    const area = fakeArea();
    const store = createHistoryStore(area);
    const sent = { text: "Ett ögonblick!", rawTsLabel: "07/26/26 8:44 AM" };

    await store.ingestBatch(ctx(), [row({ ...sent, direction: "agent" })]);
    await store.ingestBatch(ctx({ captureNow: NOW + 2000 }), [
      row({ ...sent, direction: "customer" }),
    ]);

    expect(conversationOf(area).messages).toHaveLength(1);
    expect(conversationOf(area).messages[0].direction).toBe("agent");
  });

  it("timestamps a row with the capture time when the page gave no readable one", async () => {
    const area = fakeArea();
    await createHistoryStore(area).ingestBatch(ctx(), [
      row({ text: "no tooltip at all" }),
      row({ text: "an unreadable tooltip", rawTsLabel: "just now" }),
    ]);

    const [first, second] = conversationOf(area).messages;
    expect(first.ts).toBe(NOW);
    expect(first.rawTsLabel).toBeUndefined();
    // Kept even though it could not be parsed: it is what the page said.
    expect(second.ts).toBe(NOW);
    expect(second.rawTsLabel).toBe("just now");
  });

  it("files a batch with no contact number under a key its first row settles", async () => {
    const area = fakeArea();
    const store = createHistoryStore(area);
    const opening = row({ text: "__Begin Livechat Conversation__", rawTsLabel: "07/26/26 8:42 AM" });
    const key = "synthetic:" + hash("07/26/26 8:42 AM __Begin Livechat Conversation__");

    await store.ingestBatch(ctx({ contactNo: null }), [opening, row({ text: "second" })]);
    // A re-render: the same transcript, one message longer.
    await store.ingestBatch(ctx({ contactNo: null, captureNow: NOW + 1000 }), [
      opening,
      row({ text: "second" }),
      row({ text: "third" }),
    ]);

    expect(Object.keys(conversationsOf(area))).toEqual([key]);
    expect(conversationOf(area, key).contactNo).toBe(key);
    expect(textsOf(area, key)).toEqual([
      "__Begin Livechat Conversation__",
      "second",
      "third",
    ]);
  });

  it("fills in a queue that was unreadable when the conversation opened", async () => {
    const area = fakeArea();
    const store = createHistoryStore(area);

    await store.ingestBatch(ctx({ queue: "" }), [row({ text: "one" })]);
    expect(conversationOf(area).queue).toBe("");
    expect(conversationOf(area).lang).toBeUndefined();

    await store.ingestBatch(ctx({ queue: "SJ_CI_SE_App", captureNow: NOW + 1000 }), [
      row({ text: "two" }),
    ]);
    expect(conversationOf(area).queue).toBe("SJ_CI_SE_App");
    expect(conversationOf(area).lang).toBe("se");
  });

  it("never blanks out or rewrites a queue it already knows", async () => {
    const area = fakeArea();
    const store = createHistoryStore(area);

    await store.ingestBatch(ctx(), [row({ text: "one" })]);
    await store.ingestBatch(ctx({ queue: "", captureNow: NOW + 1000 }), [row({ text: "two" })]);
    expect(conversationOf(area).queue).toBe(QUEUE);
    expect(conversationOf(area).lang).toBe("en");

    await store.ingestBatch(ctx({ queue: "SJ_CI_SE_App", captureNow: NOW + 2000 }), [
      row({ text: "three" }),
    ]);
    expect(conversationOf(area).queue).toBe(QUEUE);
    expect(conversationOf(area).lang).toBe("en");
  });

  // promotion-5 / promotion-3: the first queue read used to be final, so a
  // rail that had not caught up with an interaction switch filed the chat
  // under the previous one's language for good.
  it("lets a queue read from the interaction's own panel correct a rail guess", async () => {
    const area = fakeArea();
    const store = createHistoryStore(area);

    await store.ingestBatch(ctx({ queue: "SJ_CI_SE_App" }), [row({ text: "one" })]);
    expect(conversationOf(area)).toMatchObject({ queue: "SJ_CI_SE_App", lang: "se" });

    await store.ingestBatch(
      ctx({ queue: QUEUE, queueSource: "panel", captureNow: NOW + 1000 }),
      [row({ text: "two" })]
    );
    expect(conversationOf(area)).toMatchObject({
      queue: QUEUE,
      queueSource: "panel",
      lang: "en",
    });
  });

  it("treats a panel read as final: neither the rail nor another panel read rewrites it", async () => {
    const area = fakeArea();
    const store = createHistoryStore(area);

    await store.ingestBatch(ctx({ queueSource: "panel" }), [row({ text: "one" })]);
    await store.ingestBatch(
      ctx({ queue: "SJ_CI_SE_App", queueSource: "rail", captureNow: NOW + 1000 }),
      [row({ text: "two" })]
    );
    await store.ingestBatch(
      ctx({ queue: "SJ_CI_SE_App", queueSource: "panel", captureNow: NOW + 2000 }),
      [row({ text: "three" })]
    );
    await store.ingestBatch(
      ctx({ queue: "", queueSource: "panel", captureNow: NOW + 3000 }),
      [row({ text: "four" })]
    );
    expect(conversationOf(area)).toMatchObject({
      queue: QUEUE,
      queueSource: "panel",
      lang: "en",
    });
  });

  it("fills a blank queue from the panel the same as from the rail", async () => {
    const area = fakeArea();
    const store = createHistoryStore(area);

    // Two webchats in the rail and no card marked: the rail cannot say.
    await store.ingestBatch(ctx({ queue: "" }), [row({ text: "one" })]);
    expect(conversationOf(area).lang).toBeUndefined();

    await store.ingestBatch(
      ctx({ queue: QUEUE, queueSource: "panel", captureNow: NOW + 1000 }),
      [row({ text: "two" })]
    );
    expect(conversationOf(area)).toMatchObject({ queue: QUEUE, lang: "en" });
  });

  it("corrects a conversation stored before the queue's source was tracked", async () => {
    const legacy: ChatHistoryStore = {
      version: 1,
      conversations: {
        [CONTACT]: {
          contactNo: CONTACT,
          queue: "SJ_CI_SE_App",
          lang: "se",
          firstSeenAt: NOW,
          lastSeenAt: NOW,
          messages: [],
        },
      },
    };
    const area = fakeArea(legacy);

    await createHistoryStore(area).ingestBatch(
      ctx({ queueSource: "panel", captureNow: NOW + 1000 }),
      [row({ text: "one" })]
    );
    expect(conversationOf(area)).toMatchObject({ queue: QUEUE, lang: "en" });
  });

  it("drops the language when a correction names a queue that has none", async () => {
    const area = fakeArea();
    const store = createHistoryStore(area);

    await store.ingestBatch(ctx(), [row({ text: "one" })]);
    await store.ingestBatch(
      ctx({ queue: "SJ_CI_Kundtjanst", queueSource: "panel", captureNow: NOW + 1000 }),
      [row({ text: "two" })]
    );
    expect(conversationOf(area).queue).toBe("SJ_CI_Kundtjanst");
    expect(conversationOf(area).lang).toBeUndefined();
  });

  // promotion-9: the header can render a beat after the rows. The transcript
  // used to be filed once under its synthetic key and again under the number,
  // so every line in it counted twice towards the template suggestions.
  it("folds a transcript filed before its contact number rendered into the real conversation", async () => {
    const area = fakeArea();
    const store = createHistoryStore(area);
    const transcript = [
      row({ text: "__Begin Livechat Conversation__", rawTsLabel: "07/26/26 8:42 AM" }),
      // Its delivered check had not rendered on the first pass.
      row({ text: "Ett ögonblick, jag kollar.", rawTsLabel: "07/26/26 8:43 AM" }),
      row({ text: "ok", rawTsLabel: "07/26/26 8:44 AM" }),
    ];
    const withCheck = transcript.map((each, i) =>
      i === 1 ? { ...each, direction: "agent" as const, senderName: "Kim" } : each
    );

    await store.ingestBatch(ctx({ contactNo: null, queue: "" }), transcript);
    await store.ingestBatch(ctx({ contactNo: null, queue: "", captureNow: NOW + 500 }), [
      ...withCheck,
      row({ text: "only seen before the header", rawTsLabel: "07/26/26 8:45 AM" }),
    ]);
    await store.ingestBatch(ctx({ captureNow: NOW + 1000 }), [
      ...transcript,
      row({ text: "after the header", rawTsLabel: "07/26/26 8:46 AM" }),
    ]);

    expect(Object.keys(conversationsOf(area))).toEqual([CONTACT]);
    const conversation = conversationOf(area);
    expect(textsOf(area).sort()).toEqual(
      [
        "__Begin Livechat Conversation__",
        "Ett ögonblick, jag kollar.",
        "ok",
        "only seen before the header",
        "after the header",
      ].sort()
    );
    // Re-keyed to the real number, so a replay under it dedups against them.
    const ids = conversation.messages.map((message) => message.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(
      conversation.messages.find((m) => m.text === "Ett ögonblick, jag kollar.")?.direction
    ).toBe("agent");
    expect(conversation.firstSeenAt).toBe(NOW);
    expect(conversation.lastSeenAt).toBe(NOW + 1000);
    expect(conversation.queue).toBe(QUEUE);

    await store.ingestBatch(ctx({ captureNow: NOW + 2000 }), transcript);
    expect(conversationOf(area).messages).toHaveLength(5);
  });

  it("keeps the queue the synthetic entry learned when the real one has none", async () => {
    const area = fakeArea();
    const store = createHistoryStore(area);
    const opening = row({ text: "__Begin Livechat Conversation__", rawTsLabel: "07/26/26 8:42 AM" });

    await store.ingestBatch(ctx({ contactNo: null, queueSource: "panel" }), [opening]);
    await store.ingestBatch(
      ctx({ queue: "SJ_CI_SE_App", queueSource: "rail", captureNow: NOW + 1000 }),
      [opening]
    );

    expect(conversationOf(area)).toMatchObject({
      queue: QUEUE,
      queueSource: "panel",
      lang: "en",
    });
  });

  it("leaves a synthetic conversation alone when the transcript starts elsewhere", async () => {
    const area = fakeArea();
    const store = createHistoryStore(area);
    const other = row({ text: "someone else's chat", rawTsLabel: "07/26/26 7:00 AM" });
    const key = "synthetic:" + hash("07/26/26 7:00 AM someone else's chat");

    await store.ingestBatch(ctx({ contactNo: null }), [other]);
    await store.ingestBatch(ctx({ captureNow: NOW + 1000 }), [row({ text: "mine" })]);

    expect(Object.keys(conversationsOf(area)).sort()).toEqual([CONTACT, key].sort());
    expect(textsOf(area, key)).toEqual(["someone else's chat"]);
  });

  it("drops conversations past the retention window as it writes", async () => {
    const area = fakeArea();
    const store = createHistoryStore(area);

    await store.ingestBatch(
      ctx({ contactNo: "on-the-line", captureNow: NOW - EIGHT_HOURS }),
      [row({ text: "eight hours old exactly" })]
    );
    await store.ingestBatch(
      ctx({ contactNo: "just-over", captureNow: NOW - EIGHT_HOURS - 1 }),
      [row({ text: "one millisecond older" })]
    );
    await store.ingestBatch(ctx(), [row({ text: "now" })]);

    expect(Object.keys(conversationsOf(area)).sort()).toEqual([CONTACT, "on-the-line"]);
  });

  it("drops the batch when the read fails, rather than writing over the store", async () => {
    const warn = mutedWarn();
    const area = fakeArea();
    const store = createHistoryStore(area);
    await store.ingestBatch(ctx(), [row({ text: "one" })]);
    area.set.mockClear();

    area.get.mockRejectedValueOnce(new Error("storage is asleep"));
    await store.ingestBatch(ctx({ contactNo: "another", captureNow: NOW + 1000 }), [
      row({ text: "two" }),
    ]);

    // Retention is the only thing allowed to delete a conversation. A read that
    // failed must not take down the ones it could not see - on a chat that is
    // not currently rendering, nothing would ever bring them back.
    expect(area.set).not.toHaveBeenCalled();
    expect(Object.keys(conversationsOf(area))).toEqual([CONTACT]);
    expect(textsOf(area)).toEqual(["one"]);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("SJ Wizard:"),
      expect.any(Error)
    );
    warn.mockRestore();
  });

  it("warns and drops the batch when the write fails", async () => {
    const warn = mutedWarn();
    const area = fakeArea();
    const store = createHistoryStore(area);
    await store.ingestBatch(ctx(), [row({ text: "one" })]);

    area.set.mockRejectedValueOnce(new Error("quota exceeded"));
    await store.ingestBatch(ctx({ captureNow: NOW + 1000 }), [row({ text: "two" })]);

    // Nothing of the dropped batch reached storage - not the message, and not
    // the touch on the conversation it would have been added to.
    expect(textsOf(area)).toEqual(["one"]);
    expect(conversationOf(area).lastSeenAt).toBe(NOW);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("SJ Wizard:"),
      expect.any(Error)
    );
    warn.mockRestore();
  });

  it.each([
    { what: "is not an object at all", payload: "nope" },
    { what: "carries no version", payload: { conversations: {} } },
    { what: "came from a version this build does not know", payload: { version: 2 } },
    { what: "holds conversations that are not a map", payload: { version: 1, conversations: 7 } },
  ])("replaces a stored payload that $what", async ({ payload }) => {
    const area = fakeArea(payload);

    await createHistoryStore(area).ingestBatch(ctx(), [row({ text: "one" })]);

    expect(storedStore(area)?.version).toBe(1);
    expect(Object.keys(conversationsOf(area))).toEqual([CONTACT]);
    expect(textsOf(area)).toEqual(["one"]);
  });

  it("drops a stored entry that is not a conversation and carries on", async () => {
    // A readable envelope is no promise about what is filed inside it, and the
    // ingest reads a conversation's messages and its lastSeenAt without asking.
    // An entry it cannot read is dropped on the way in, exactly as the envelope
    // is: a batch that threw here would be absorbed by the chain and lost
    // silently, on this batch and on every one after it.
    const area = fakeArea({ version: 1, conversations: { [CONTACT]: 7 } });
    const store = createHistoryStore(area);

    await expect(
      store.ingestBatch(ctx(), [row({ text: "one" })])
    ).resolves.toBeUndefined();
    expect(textsOf(area)).toEqual(["one"]);

    // And the store is still taking batches, rather than wedged on the first.
    await store.ingestBatch(ctx({ captureNow: NOW + 1000 }), [
      row({ text: "one" }),
      row({ text: "two" }),
    ]);
    expect(textsOf(area)).toEqual(["one", "two"]);
  });

  it.each([
    { what: "is not an object", entry: "yesterday" },
    { what: "holds no messages array", entry: { contactNo: CONTACT, lastSeenAt: NOW } },
    {
      what: "holds no last-seen time",
      entry: { contactNo: CONTACT, messages: [] },
    },
  ])("drops a stored conversation that $what", async ({ entry }) => {
    const area = fakeArea({
      version: 1,
      conversations: { "kept-alone": kept(), broken: entry },
    });

    await createHistoryStore(area).ingestBatch(ctx(), [row({ text: "one" })]);

    // The neighbour is untouched: one unreadable entry costs only itself.
    expect(Object.keys(conversationsOf(area)).sort()).toEqual([
      CONTACT,
      "kept-alone",
    ]);
    expect(textsOf(area, "kept-alone")).toEqual(["still here"]);
  });
});

describe("pruneExpired", () => {
  it("drops what the retention window has passed and keeps the rest", async () => {
    const area = fakeArea();
    const store = createHistoryStore(area);
    await store.ingestBatch(
      ctx({ contactNo: "on-the-line", captureNow: NOW - EIGHT_HOURS }),
      [row({ text: "eight hours old exactly" })]
    );
    await store.ingestBatch(
      ctx({ contactNo: "just-over", captureNow: NOW - EIGHT_HOURS - 1 }),
      [row({ text: "one millisecond older" })]
    );
    area.set.mockClear();

    await store.pruneExpired(NOW);

    expect(area.set).toHaveBeenCalledTimes(1);
    expect(Object.keys(conversationsOf(area))).toEqual(["on-the-line"]);
  });

  it("writes nothing when there is nothing to drop", async () => {
    const area = fakeArea();
    const store = createHistoryStore(area);
    await store.ingestBatch(ctx(), [row({ text: "one" })]);
    area.set.mockClear();

    await store.pruneExpired(NOW + 1000);

    expect(area.set).not.toHaveBeenCalled();
    expect(Object.keys(conversationsOf(area))).toEqual([CONTACT]);
  });

  it("writes nothing when there is no store yet", async () => {
    const area = fakeArea();
    await createHistoryStore(area).pruneExpired(NOW);
    expect(area.set).not.toHaveBeenCalled();
  });

  it("leaves everything alone when the read fails", async () => {
    const warn = mutedWarn();
    const area = fakeArea();
    const store = createHistoryStore(area);
    // Expired, so a read that had worked would have dropped it.
    await store.ingestBatch(ctx({ captureNow: NOW - EIGHT_HOURS - 1 }), [
      row({ text: "one" }),
    ]);
    area.set.mockClear();
    area.get.mockRejectedValueOnce(new Error("storage is asleep"));

    await store.pruneExpired(NOW);

    expect(area.set).not.toHaveBeenCalled();
    expect(Object.keys(conversationsOf(area))).toEqual([CONTACT]);
    warn.mockRestore();
  });
});

describe("overlapping calls", () => {
  it("does not let two batches in flight at once erase each other", async () => {
    const area = fakeArea();
    slowRead(area);
    const store = createHistoryStore(area);

    await Promise.all([
      store.ingestBatch(ctx({ contactNo: "first" }), [row({ text: "one" })]),
      store.ingestBatch(ctx({ contactNo: "second" }), [row({ text: "two" })]),
    ]);

    expect(Object.keys(conversationsOf(area))).toEqual(["first", "second"]);
    expect(textsOf(area, "first")).toEqual(["one"]);
    expect(textsOf(area, "second")).toEqual(["two"]);
  });

  it("keeps both messages when two batches for one conversation overlap", async () => {
    const area = fakeArea();
    slowRead(area);
    const store = createHistoryStore(area);

    await Promise.all([
      store.ingestBatch(ctx(), [row({ text: "one", rawTsLabel: "07/26/26 8:44 AM" })]),
      store.ingestBatch(ctx({ captureNow: NOW + 1000 }), [
        row({ text: "two", rawTsLabel: "07/26/26 8:45 AM" }),
      ]),
    ]);

    expect(textsOf(area)).toEqual(["one", "two"]);
  });

  it("does not let the boot sweep erase a batch that landed while it ran", async () => {
    const area = fakeArea();
    const store = createHistoryStore(area);
    await store.ingestBatch(
      ctx({ contactNo: "yesterday", captureNow: NOW - EIGHT_HOURS - 1 }),
      [row({ text: "long gone" })]
    );
    slowRead(area);

    // What boot actually does: sweep, while the observer's first batch of the
    // conversation on screen is already on its way in.
    await Promise.all([
      store.ingestBatch(ctx(), [row({ text: "one" })]),
      store.pruneExpired(NOW),
    ]);

    expect(Object.keys(conversationsOf(area))).toEqual([CONTACT]);
    expect(textsOf(area)).toEqual(["one"]);
  });
});

describe("historyArea", () => {
  // There is no chrome in node, so this is the in-memory fallback the harness
  // and the dev page run on - the one area whose promises are ours to keep.

  it("hands out one area rather than a fresh empty one per call", async () => {
    await historyArea().set({ "sjw:one-area": "written once" });
    expect(await historyArea().get("sjw:one-area")).toEqual({
      "sjw:one-area": "written once",
    });
  });

  it("hands back a graph of its own, so an edit cannot reach what it stored", async () => {
    const area = historyArea();
    await createHistoryStore(area).ingestBatch(ctx(), [row({ text: "one" })]);

    const read = await readBack(area);
    read.conversations[CONTACT].messages.length = 0;
    read.conversations[CONTACT].queue = "tampered";

    const again = await readBack(area);
    expect(again.conversations[CONTACT].queue).toBe(QUEUE);
    expect(again.conversations[CONTACT].messages.map((message) => message.text)).toEqual([
      "one",
    ]);
  });
});

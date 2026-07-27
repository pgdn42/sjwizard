import { describe, expect, it, vi } from "vitest";
import type { ChatHistoryConversation, ChatHistoryStore, ParsedRow } from "./types";
import type { CaptureContext } from "./store";
import { createHistoryStore } from "./store";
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

  it("starts from an empty store when the read fails", async () => {
    const warn = mutedWarn();
    const area = fakeArea();
    area.get.mockRejectedValueOnce(new Error("storage is asleep"));

    await createHistoryStore(area).ingestBatch(ctx(), [row({ text: "one" })]);

    expect(storedStore(area)?.version).toBe(1);
    expect(textsOf(area)).toEqual(["one"]);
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
});

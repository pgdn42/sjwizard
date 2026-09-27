import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  livePromoted,
  rememberPromoted,
  snapshotFrom,
  subscribe,
} from "./storage";

// `snapshotFrom` is the part of the storage layer most worth pinning: the
// chrome wrapping around it degrades rather than decides. What this covers is
// the promise the page is built on - that a snapshot always has every shape in
// it, whatever storage handed back. The one write the page makes, the promoted
// set, is pinned at the end against a stand-in chrome, because what it must
// never do - keep text, keep things forever, reject - is decided in there.

const HISTORY_KEY = "sjw:chatHistory";
const TEMPLATES_KEY = "sjw:chatTemplates";

const storedHistory = {
  version: 1,
  conversations: {
    "600120045301": {
      contactNo: "600120045301",
      queue: "SJ_CI_EN_App",
      lang: "en",
      firstSeenAt: 1,
      lastSeenAt: 2,
      messages: [],
    },
  },
};

const storedMirror = {
  updatedAt: "2026-07-27T06:00:00.000Z",
  templates: [
    {
      id: "t1",
      labelSE: "Hälsning",
      contentSE: "Hej!",
      labelEN: "Greeting",
      contentEN: "Hi!",
      completeWhole: false,
      triggersSE: [],
      triggersEN: [],
    },
  ],
};

describe("snapshotFrom", () => {
  it("reads both keys out of one get", () => {
    const snapshot = snapshotFrom({
      [HISTORY_KEY]: storedHistory,
      [TEMPLATES_KEY]: storedMirror,
    });

    expect(snapshot.history).toEqual(storedHistory);
    expect(snapshot.mirror).toEqual(storedMirror);
    expect(snapshot.error).toBe(false);
  });

  it("reads a first run - nothing stored yet - as empty, not broken", () => {
    const snapshot = snapshotFrom({});

    expect(snapshot.history).toEqual({ version: 1, conversations: {} });
    expect(snapshot.mirror).toEqual({ updatedAt: "", templates: [] });
    expect(snapshot.error).toBe(false);
  });

  it("survives a get that returned nothing at all", () => {
    expect(snapshotFrom(undefined).history.conversations).toEqual({});
    expect(snapshotFrom(null).mirror.templates).toEqual([]);
  });

  it("drops a history written by a version this build cannot read", () => {
    const snapshot = snapshotFrom({
      [HISTORY_KEY]: { version: 2, conversations: storedHistory.conversations },
    });

    expect(snapshot.history).toEqual({ version: 1, conversations: {} });
  });

  it("drops a history whose conversations are not conversations", () => {
    const snapshot = snapshotFrom({
      [HISTORY_KEY]: { version: 1, conversations: "everything" },
    });

    expect(snapshot.history.conversations).toEqual({});
  });

  it("drops the one conversation it cannot read and keeps its neighbours", () => {
    // A readable store is no promise about what is filed inside it, and the
    // page sorts on lastSeenAt and maps over messages without asking. The
    // unreadable entry costs itself; the rest of the shift still renders.
    const snapshot = snapshotFrom({
      [HISTORY_KEY]: {
        version: 1,
        conversations: {
          ...storedHistory.conversations,
          "600120045302": "closed a while ago",
          "600120045303": { contactNo: "600120045303", lastSeenAt: 2 },
          "600120045304": { contactNo: "600120045304", messages: [] },
        },
      },
    });

    expect(Object.keys(snapshot.history.conversations)).toEqual(["600120045301"]);
  });

  it("drops a mirror whose templates are not a list", () => {
    const snapshot = snapshotFrom({
      [TEMPLATES_KEY]: { updatedAt: "2026-07-27T06:00:00.000Z", templates: {} },
    });

    expect(snapshot.mirror).toEqual({ updatedAt: "", templates: [] });
  });

  it("keeps a mirror whose write time is missing", () => {
    const snapshot = snapshotFrom({
      [TEMPLATES_KEY]: { templates: storedMirror.templates },
    });

    expect(snapshot.mirror.updatedAt).toBe("");
    expect(snapshot.mirror.templates).toHaveLength(1);
  });

  it("keeps one broken key from taking the other down", () => {
    const snapshot = snapshotFrom({
      [HISTORY_KEY]: "not a store",
      [TEMPLATES_KEY]: storedMirror,
    });

    expect(snapshot.history.conversations).toEqual({});
    expect(snapshot.mirror.templates).toHaveLength(1);
  });
});

const PROMOTED_KEY = "sjw:promotedSuggestions";
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 8, 27);

describe("the promoted-suggestion set", () => {
  it("reads live hashes into the snapshot and drops expired ones", () => {
    const snapshot = snapshotFrom(
      { [PROMOTED_KEY]: { aaaa0001: NOW + DAY, aaaa0002: NOW - 1, aaaa0003: NOW } },
      NOW
    );

    expect([...snapshot.promoted]).toEqual(["aaaa0001"]);
  });

  it("reads a missing or unreadable set as empty", () => {
    expect(snapshotFrom({}, NOW).promoted.size).toBe(0);
    expect(snapshotFrom({ [PROMOTED_KEY]: "nope" }, NOW).promoted.size).toBe(0);
    expect(snapshotFrom({ [PROMOTED_KEY]: ["aaaa0001"] }, NOW).promoted.size).toBe(0);
    expect(
      livePromoted({ aaaa0001: "tomorrow", aaaa0002: NOW + DAY }, NOW)
    ).toEqual({ aaaa0002: NOW + DAY });
  });

  describe("rememberPromoted", () => {
    let stored: { [key: string]: unknown };
    const set = vi.fn(async (items: { [key: string]: unknown }) => {
      Object.assign(stored, items);
    });

    beforeEach(() => {
      stored = {};
      set.mockClear();
      vi.stubGlobal("chrome", {
        storage: {
          local: {
            get: vi.fn(async (key: string) => ({ [key]: stored[key] })),
            set,
          },
        },
      });
    });
    afterEach(() => vi.unstubAllGlobals());

    it("stores each hash for thirty days, and nothing else", async () => {
      await rememberPromoted(["aaaa0001", "aaaa0002"], NOW);

      expect(stored).toEqual({
        [PROMOTED_KEY]: { aaaa0001: NOW + 30 * DAY, aaaa0002: NOW + 30 * DAY },
      });
    });

    it("prunes what has expired on the way through", async () => {
      stored[PROMOTED_KEY] = { old00001: NOW - DAY, live0001: NOW + DAY };

      await rememberPromoted(["new00001"], NOW);

      expect(stored[PROMOTED_KEY]).toEqual({
        live0001: NOW + DAY,
        new00001: NOW + 30 * DAY,
      });
    });

    it("never rejects when storage does", async () => {
      set.mockRejectedValueOnce(new Error("quota"));
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

      await expect(rememberPromoted(["aaaa0001"], NOW)).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    });
  });

  it("does nothing outside the extension, where there is no chrome", async () => {
    await expect(rememberPromoted(["aaaa0001"], NOW)).resolves.toBeUndefined();
  });

  it("wakes the page when another tab promotes a suggestion", () => {
    let listener: ((changes: object, area: string) => void) | undefined;
    vi.stubGlobal("chrome", {
      storage: {
        onChanged: {
          addListener: (fn: typeof listener) => (listener = fn),
          removeListener: () => {},
        },
      },
    });
    const onChange = vi.fn();
    const unsubscribe = subscribe(onChange);

    listener!({ [PROMOTED_KEY]: { newValue: {} } }, "local");
    listener!({ "sjw:autocompleteEnabled": { newValue: true } }, "local");

    expect(onChange).toHaveBeenCalledTimes(1);
    unsubscribe();
    vi.unstubAllGlobals();
  });
});

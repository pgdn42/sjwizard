import { describe, expect, it } from "vitest";
import { snapshotFrom } from "./storage";

// `snapshotFrom` is the only part of the storage layer that is worth pinning:
// the chrome wrapping around it degrades rather than decides, and the house has
// never unit-tested that. What this covers is the promise the page is built on -
// that a snapshot always has both shapes in it, whatever storage handed back.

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

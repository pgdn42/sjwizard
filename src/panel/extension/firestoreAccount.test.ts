import { beforeEach, describe, expect, it, vi } from "vitest";
import { withoutUndefined, templateFields } from "../stored";
import type { TemplateDraft } from "../ports";

// Firestore itself is faked here, below firestoreService.ts, because what
// matters is which of its snapshots count as the server having spoken, and what
// exactly is written. An offline "empty" taken for an answer would empty the
// copy, and then nothing would be left to show.

type Metadata = { fromCache: boolean; hasPendingWrites: boolean };
type Raise = { next: (snapshot: unknown) => void; error: (error: Error) => void; options: unknown };

const fake = vi.hoisted(() => ({
  listeners: [] as unknown[],
  set: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  remove: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  auth: { currentUser: { uid: "elin" } as { uid: string } | null },
  /** What the settings document holds when a transaction reads it. */
  stored: null as object | null,
}));
vi.mock("firebase/firestore", () => ({
  collection: (_db: unknown, name: string) => name,
  doc: (_db: unknown, name: string, id: string) => `${name}/${id}`,
  query: (name: string) => name,
  where: () => null,
  or: () => null,
  onSnapshot: (_target: unknown, options: unknown, next: Raise["next"], error: Raise["error"]) => {
    fake.listeners.push({ next, error, options });
    return () => {};
  },
  setDoc: fake.set,
  deleteDoc: fake.remove,
  runTransaction: async (_db: unknown, work: (transaction: unknown) => Promise<void>) =>
    work({
      get: async () => ({ exists: () => fake.stored !== null, data: () => fake.stored }),
      set: (...args: unknown[]) => void fake.set(...args),
    }),
}));
vi.mock("firebase/auth", () => ({ onAuthStateChanged: vi.fn(), signOut: vi.fn() }));
vi.mock("../../services/firebase", () => ({ auth: fake.auth, db: {} }));

import { firestoreAccount } from "./firestoreAccount";

const SERVER: Metadata = { fromCache: false, hasPendingWrites: false };
const settingsDoc = (data: object | null, metadata: Metadata) => ({
  metadata,
  exists: () => data !== null,
  data: () => data,
});
const list = (docs: Record<string, object>, metadata: Metadata) => ({
  metadata,
  docs: Object.entries(docs).map(([id, data]) => ({ id, data: () => data })),
});
const last = () => fake.listeners.at(-1) as Raise;

beforeEach(() => {
  fake.set.mockClear();
  fake.remove.mockClear();
  fake.auth.currentUser = { uid: "elin" };
});

describe("reading the settings", () => {
  it("passes on only what the server has said", () => {
    const onSettings = vi.fn();
    const onError = vi.fn();
    firestoreAccount.watchSettings("elin", onSettings, onError);
    const { next, options } = last();
    // Without this, a "missing" that was first seen offline is never confirmed.
    expect(options).toEqual({ includeMetadataChanges: true });

    next(settingsDoc({ userName: "ours" }, { fromCache: false, hasPendingWrites: true }));
    next(settingsDoc({ userName: "old" }, { fromCache: true, hasPendingWrites: false }));
    expect(onSettings).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();

    next(settingsDoc({ userName: "Elin" }, SERVER));
    expect(onSettings.mock.calls).toEqual([[{ userName: "Elin" }]]);
  });

  it("tells a missing document from one that could not be reached", () => {
    const onSettings = vi.fn();
    const onError = vi.fn();
    firestoreAccount.watchSettings("elin", onSettings, onError);

    last().next(settingsDoc(null, { fromCache: true, hasPendingWrites: false }));
    expect(onSettings).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);

    last().next(settingsDoc(null, SERVER));
    expect(onSettings.mock.calls).toEqual([[null]]);
  });
});

describe("reading templates", () => {
  it("does not take an offline empty list for an empty account", () => {
    const onTemplates = vi.fn();
    firestoreAccount.watchTemplates("chat", "elin", onTemplates, vi.fn());
    last().next(list({}, { fromCache: true, hasPendingWrites: false }));
    last().next(list({}, { fromCache: false, hasPendingWrites: true }));
    expect(onTemplates).not.toHaveBeenCalled();
    last().next(list({}, SERVER));
    expect(onTemplates.mock.calls).toEqual([[[]]]);
  });

  it("makes templates of every age alike", () => {
    const onTemplates = vi.fn();
    firestoreAccount.watchTemplates("templates", "elin", onTemplates, vi.fn());
    last().next(
      list(
        {
          old: { id: "wrong", label: "Gammal", content: "Text", ownerId: "elin", updatedAt: "2025" },
          new: { labelSE: "", label: "", labelEN: "New", contentEN: "Text", visibility: "public", triggersSE: ["a", 1] },
        },
        SERVER
      )
    );
    const empty = { ownerId: "", visibility: "private", labelSE: "", contentSE: "", labelEN: "", contentEN: "" };
    expect(onTemplates.mock.calls[0][0]).toEqual([
      { ...empty, id: "old", ownerId: "elin", labelSE: "Gammal", contentSE: "Text" },
      { ...empty, id: "new", visibility: "public", labelEN: "New", contentEN: "Text", triggersSE: ["a"] },
    ]);
  });
});

describe("writing", () => {
  const at = "2026-12-20T10:00:00.000Z";
  const template: TemplateDraft = {
    ownerId: "elin",
    visibility: "private",
    labelSE: "Hej",
    contentSE: "Hej!",
    labelEN: "Hi",
    contentEN: "Hi!",
    triggersSE: ["hej"],
    triggersEN: undefined,
    completeWhole: true,
  };
  // As an editor might hand it over.
  const fields = (kind: "chat" | "templates") => templateFields(kind, { ...template, id: "a" } as TemplateDraft);

  it("writes a chat template under its own id, with neither an id in it nor anything undefined", async () => {
    await firestoreAccount.send("elin", {
      id: "1", at, type: "set", list: "chat", templateId: "a", fields: fields("chat"), isNew: true,
    });
    const { triggersEN, ...rest } = template;
    expect(triggersEN).toBeUndefined();
    expect(fake.set.mock.calls).toEqual([["chatTemplates/a", { ...rest, createdAt: at }, { merge: true }]]);
    expect(Object.keys(fake.set.mock.calls[0][1] as object)).not.toContain("triggersEN");
  });

  it("keeps older installs able to read a template", async () => {
    await firestoreAccount.send("elin", {
      id: "1", at, type: "set", list: "templates", templateId: "a", fields: fields("templates"),
    });
    expect(fake.set.mock.calls[0]).toEqual([
      "templates/a",
      {
        ownerId: "elin",
        visibility: "private",
        labelSE: "Hej",
        contentSE: "Hej!",
        labelEN: "Hi",
        contentEN: "Hi!",
        label: "Hej",
        content: "Hej!",
        updatedAt: at,
      },
      { merge: true },
    ]);
  });

  it("starts an account only while it has no settings, and changes one only when it has", async () => {
    const start = { id: "1", at, type: "settings", patch: { theme: "sj" }, starts: true } as const;
    fake.stored = { theme: "dark" };
    await firestoreAccount.send("elin", start);
    expect(fake.set).not.toHaveBeenCalled();

    fake.stored = null;
    await expect(
      firestoreAccount.send("elin", { id: "2", at, type: "settings", patch: { theme: "sj" } })
    ).rejects.toThrow();
    expect(fake.set).not.toHaveBeenCalled();

    await firestoreAccount.send("elin", start);
    expect(fake.set.mock.calls).toEqual([["userSettings/elin", { theme: "sj" }, { merge: true }]]);
  });

  it("merges a list of buttons with what is stored when it lands", async () => {
    const [a, b, c] = ["a", "b", "c"].map((id) => ({ id, label: id }));
    fake.stored = { copyConfig: { ersattning: [a, c] } };
    await firestoreAccount.send("elin", {
      id: "1", at, type: "settings", patch: { copyConfig: { ersattning: [a, b] } }, base: { ersattning: [a] },
    });
    expect(fake.set.mock.calls[0][1]).toEqual({ copyConfig: { ersattning: [a, b, c] } });
  });

  it("merges settings and removes templates", async () => {
    fake.stored = { theme: "dark" };
    await firestoreAccount.send("elin", { id: "1", at, type: "settings", patch: { theme: "sj" } });
    await firestoreAccount.send("elin", { id: "2", at, type: "remove", list: "templates", templateId: "a" });
    expect(fake.set.mock.calls).toEqual([["userSettings/elin", { theme: "sj" }, { merge: true }]]);
    expect(fake.remove.mock.calls).toEqual([["templates/a"]]);
  });

  it("writes nothing as somebody else, or as nobody", async () => {
    const change = { id: "1", at, type: "remove", list: "chat", templateId: "a" } as const;
    fake.auth.currentUser = { uid: "anna" };
    await expect(firestoreAccount.send("elin", change)).rejects.toThrow();
    fake.auth.currentUser = null;
    await expect(firestoreAccount.send("elin", change)).rejects.toThrow();
    expect(fake.remove).not.toHaveBeenCalled();
  });
});

describe("withoutUndefined", () => {
  it("reaches into lists of layouts, where a reset height is undefined", () => {
    expect(withoutUndefined({ a: [{ id: "chat", bodyHeight: undefined }], b: { c: undefined, d: null } })).toEqual({
      a: [{ id: "chat" }],
      b: { d: null },
    });
  });
});

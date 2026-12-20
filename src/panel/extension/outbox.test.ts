import { describe, expect, it } from "vitest";
import type { PanelTemplate, TemplateDraft } from "../ports";
import { BROWSER_SESSION } from "../stored";
import {
  decideSession,
  entriesWith,
  firstMeeting,
  forBrowser,
  isOutbox,
  isRemembered,
  queue,
  settingsWith,
  stamp,
  type Change,
  type Edit,
} from "./outbox";

const ELIN = { uid: "elin", email: "elin@example.com" };
const ANNA = { uid: "anna", email: null };

const set = (templateId: string, fields: Record<string, unknown>, isNew?: true): Edit => ({
  type: "set",
  list: "chat",
  templateId,
  fields,
  ...(isNew && { isNew }),
});
const patch = (values: Record<string, unknown>): Edit => ({ type: "settings", patch: values });
const queued = (...edits: Edit[]): Change[] => edits.reduce<Change[]>((all, edit) => queue(all, stamp(edit)), []);
/** Without the id and the time, which are different every time. */
const plain = (changes: Change[]) =>
  changes.map((change): Partial<Change> => ({ ...change, id: undefined, at: undefined }));

describe("queue", () => {
  it("keeps the order of changes to different things", () => {
    expect(plain(queued(set("a", { x: 1 }), patch({ theme: "sj" }), set("b", { x: 2 })))).toMatchObject([
      { templateId: "a" },
      { type: "settings" },
      { templateId: "b" },
    ]);
  });

  it("takes an earlier change to the same thing up into the new one", () => {
    const changes = queued(
      patch({ theme: "sj", layoutNames: { "1": "Dag" } }),
      set("a", { labelSE: "A", visibility: "public" }, true),
      patch({ userName: "Elin", layoutNames: { "2": "Kväll" } }),
      set("a", { labelSE: "B" })
    );
    expect(changes).toMatchObject([
      { patch: { theme: "sj", userName: "Elin", layoutNames: { "1": "Dag", "2": "Kväll" } } },
      // Still new to the account, so it still needs its time of creation.
      { fields: { labelSE: "B", visibility: "public" }, isNew: true },
    ]);
  });

  it("gives the result a new id, for the old one may be on its way", () => {
    const [first] = queued(set("a", { labelSE: "A" }));
    const [second] = queue([first], stamp(set("a", { labelSE: "B" })));
    expect(second.id).not.toBe(first.id);
  });

  it("lets a removal replace an edit, but still be sent", () => {
    const changes = queued(set("a", { labelSE: "A" }), { type: "remove", list: "chat", templateId: "a" });
    expect(changes).toMatchObject([{ type: "remove", templateId: "a" }]);
    expect(changes).toHaveLength(1);
  });

  it("does not mix up the two lists", () => {
    expect(queued(set("a", {}), { type: "remove", list: "templates", templateId: "a" })).toHaveLength(2);
  });

  it("puts the start of an account first and by itself", () => {
    const start: Edit = { type: "settings", patch: { theme: "original" }, starts: true };
    const changes = queued(patch({ theme: "sj" }), start, patch({ userName: "Elin" }), start);
    expect(changes).toMatchObject([{ starts: true }, { patch: { theme: "sj", userName: "Elin" } }]);
    expect(changes).toHaveLength(2);
  });
});

describe("what the account says, with what is still waiting on top", () => {
  const waiting = queued(
    patch({ copyConfig: { notes: ["mine"] } }),
    set("a", { labelSE: "Mine" }),
    set("new", { labelSE: "New" }, true),
    { type: "remove", list: "chat", templateId: "b" }
  );

  it("keeps the rest of the settings", () => {
    const server = { theme: "sj", copyConfig: { notes: ["theirs"], chat: ["theirs"] } };
    expect(settingsWith(server, waiting)).toEqual({ theme: "sj", copyConfig: { notes: ["mine"], chat: ["theirs"] } });
    expect(server.copyConfig.notes).toEqual(["theirs"]);
  });

  it("keeps the rest of the list, unreadable entries too", () => {
    const server = [{ id: "a", labelSE: "Theirs", other: 1 }, null, { id: "b" }, { id: "c" }];
    const merged = [{ id: "a", labelSE: "Mine", other: 1 }, null, { id: "c" }, { id: "new", labelSE: "New" }];
    expect(entriesWith("chat", server, waiting)).toEqual(merged);
    // Doing it again changes nothing, as when a change is sent twice.
    expect(entriesWith("chat", merged, waiting)).toEqual(merged);
    expect(entriesWith("templates", server, waiting)).toEqual(server);
  });
});

describe("decideSession", () => {
  it.each([
    ["nobody, ever", null, null, BROWSER_SESSION],
    ["signed in", null, ELIN, ELIN],
    ["signed out of a used account", { mode: "account", account: ELIN }, null, ELIN],
    ["signed in to another account", { mode: "account", account: ELIN }, ANNA, ANNA],
    ["a chosen browser", { mode: "browser", account: ELIN }, ELIN, BROWSER_SESSION],
    ["a chosen browser, signed out", { mode: "browser", account: ELIN }, null, BROWSER_SESSION],
  ] as const)("%s", (_case, remembered, user, session) => {
    expect(decideSession(remembered, user)).toEqual(session);
  });
});

describe("stored values that are not what they should be", () => {
  it("are told apart", () => {
    expect(isRemembered({ mode: "browser" })).toBe(true);
    expect(isRemembered({ mode: "account", account: ELIN })).toBe(true);
    expect([{}, "browser", null, { mode: "account", account: {} }].some(isRemembered)).toBe(false);
    expect(isOutbox(queued(patch({ theme: "sj" })))).toBe(true);
    expect([{}, [null], [{ id: "a" }], [{ id: "a", type: "drop" }]].some(isOutbox)).toBe(false);
  });
});

const texts = (label: string): Omit<TemplateDraft, "ownerId" | "visibility"> => ({
  labelSE: label,
  contentSE: label,
  labelEN: "",
  contentEN: "",
});
const template = (id: string, label: string, ownerId = "local"): PanelTemplate => ({
  id,
  ownerId,
  visibility: "private",
  ...texts(label),
});
const standard = {
  settings: { theme: "original" },
  chat: [{ ownerId: "x", visibility: "private" as const, ...texts("Standard") }],
  templates: [],
};

describe("firstMeeting", () => {
  const browser = {
    settings: { theme: "sj", chatTemplateOrder: ["l3", "l1", "l2"] },
    chat: [template("l1", "Standard"), template("l2", "Egen"), template("l3", " Hej "), template("l4", "Allas", "anna")],
    templates: [],
  };

  it("adds to a used account only the user's own templates that it lacks", () => {
    const account = { settings: { theme: "dark" }, chat: [template("s1", "Hej", "elin")], templates: [] };
    const { settings, edits } = firstMeeting("elin", account, browser, standard);
    expect(settings).toBe(account.settings);
    expect(edits).toEqual([
      expect.objectContaining({ type: "set", fields: { ownerId: "elin", visibility: "private", ...texts("Egen") } }),
    ]);
  });

  it("adds nothing when the browser has not been used", () => {
    const account = { settings: {}, chat: [], templates: [] };
    expect(firstMeeting("elin", account, null, standard).edits).toEqual([]);
  });

  it("starts a new account with all of it, in the same order", () => {
    // Public templates are there for everybody, also in a new account.
    const account = { settings: null, chat: [template("p1", "Hej", "anna")], templates: [] };
    const { settings, edits } = firstMeeting("elin", account, browser, standard);
    const [start, ...sets] = edits;
    expect(start).toEqual({ type: "settings", patch: settings, starts: true });
    const ids = Object.fromEntries(sets.flatMap((e) => (e.type === "set" ? [[e.fields.labelSE, e.templateId]] : [])));
    expect(Object.keys(ids)).toEqual(["Standard", "Egen"]);
    expect(settings).toEqual({ theme: "sj", chatTemplateOrder: ["p1", ids.Standard, ids.Egen] });
  });

  it("starts a new account with the standard content otherwise", () => {
    const { settings, edits } = firstMeeting("elin", { settings: null, chat: [], templates: [] }, null, standard);
    expect(settings).toEqual(standard.settings);
    expect(edits).toMatchObject([{ starts: true }, { fields: { ownerId: "elin", labelSE: "Standard" } }]);
  });
});

describe("forBrowser", () => {
  it("makes the account's templates the browser's, under new ids", () => {
    const content = {
      settings: { theme: "sj", chatTemplateOrder: ["b", "a", "gone"] },
      chat: [template("a", "A", "elin"), template("b", "B", "anna")],
      templates: [],
    };
    const { settings, chat } = forBrowser("elin", content);
    expect(chat.map((t) => [t.labelSE, t.ownerId])).toEqual([
      ["A", "local"],
      ["B", "anna"],
    ]);
    expect(chat.some((t) => t.id === "a" || t.id === "b")).toBe(false);
    expect(settings).toEqual({ theme: "sj", chatTemplateOrder: [chat[1].id, chat[0].id, "gone"] });
  });
});

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomButton } from "../../types";
import type { PanelTemplate, Session, TemplateDraft } from "../ports";
import { standardTemplates } from "../standard";
import type { Plain } from "../stored";
import { FIRST_READ_LIMIT_MS } from "./extensionBackend";
import { FakeServer, openWindow, room, settle, useFakeBrowser } from "./fakeAccount";

vi.mock("./SignIn", () => ({ SignIn: () => null }));

// The account has been emptied by its own panel before, by writing on a guess
// about what it held. Most of what is below is about that, and is asserted on
// what ended up on the server and in the browser, not on calls.

const ELIN: Session = { uid: "uid-elin", email: "elin@example.com" };
const OTHER: Session = { uid: "uid-other", email: "other@example.com" };

const button = (id: string): CustomButton => ({
  id,
  label: id,
  icon: "CopyIcon",
  type: "copy",
  displayType: "text",
  template: id,
});
const draft = (label: string, ownerId: string, over: Partial<TemplateDraft> = {}): TemplateDraft => ({
  ownerId,
  visibility: "private",
  labelSE: label,
  contentSE: `${label} text`,
  labelEN: "",
  contentEN: "",
  ...over,
});
const labels = (templates: PanelTemplate[] | null) => templates?.map((t) => t.labelSE) ?? null;
const standardCount = standardTemplates("chat", "").length;
/** Enough for the dozen or so writes that a new account starts with. */
const settleNewAccount = () => settle(60);

/** An account somebody has used for a year. */
const usedAccount = () => {
  const server = new FakeServer();
  server.settings.set(ELIN.uid, {
    userName: "Elin",
    activeLayoutId: "2",
    copyConfig: { ersattning: [button("mine")], notes: [button("note")] },
    layoutNames: { "1": "Dag" },
    chatTemplateOrder: ["c1"],
  });
  server.lists.chat = [{ id: "c1", ...draft("Hej", ELIN.uid) }];
  server.lists.templates = [{ id: "t1", ...draft("Brev", ELIN.uid) }];
  return server;
};
/** The same, from a computer where it has been in use. The panel is closed. */
async function withCopy(server = usedAccount()) {
  const first = openWindow(server, ELIN);
  await settle();
  first.close();
  return server;
}

const keysWith = (part: string) =>
  Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).filter((k) => k.includes(part));
const stored = (key: string) => JSON.parse(localStorage.getItem(`sjwizard:${key}`) ?? "null");

let restore: () => void;
beforeEach(() => {
  restore = useFakeBrowser();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  restore();
});

describe("who the panel is for", () => {
  it("says nothing before Firebase has", async () => {
    const w = openWindow(usedAccount());
    await settle();
    expect(w.shown.sessions).toEqual([]);
    expect(w.shown.state).toBeNull();

    w.account.says(ELIN);
    await settle();
    expect(w.shown.sessions).toEqual([ELIN.uid]);
  });

  it("gives somebody who never signed in the browser, with standard content and no outbox", async () => {
    const w = openWindow(usedAccount(), null);
    await settle();
    expect(w.shown.session).toEqual({ uid: "local", email: null });
    expect(w.shown.chat).toHaveLength(standardCount);
    expect(w.shown.state).toEqual({ mode: "browser", email: null, signedIn: false, waiting: 0 });

    await w.backend.saveSettings("local", { userName: "Kim" });
    await settle();
    expect(w.shown.settings).toMatchObject({ userName: "Kim" });
    expect(w.account.sent).toEqual([]);
    expect(keysWith("outbox")).toEqual([]);
  });

  it("keeps showing a signed-out account, still editable", async () => {
    const w = openWindow(await withCopy(), null);
    await settle();
    expect(w.shown.session).toEqual(ELIN);
    expect(w.shown.state).toEqual({ mode: "account", email: ELIN.email, signedIn: false, waiting: 0 });
    expect(w.shown.settings).toMatchObject({ userName: "Elin" });
    expect(labels(w.shown.chat)).toEqual(["Hej"]);

    await w.backend.addTemplate("chat", draft("Ny", ELIN.uid));
    await settle();
    expect(labels(w.shown.chat)).toEqual(["Hej", "Ny"]);
    expect(w.shown.state?.waiting).toBe(1);
    expect(w.account.sent).toEqual([]);
  });

  it("changes nothing on screen when signing out", async () => {
    const w = openWindow(usedAccount(), ELIN);
    await settle();
    await w.backend.signOut!();
    await settle();
    expect(w.shown.sessions).toEqual([ELIN.uid]);
    expect(labels(w.shown.chat)).toEqual(["Hej"]);
    expect(w.shown.state).toMatchObject({ mode: "account", signedIn: false });
  });

  it("stays in a chosen browser although Firebase is signed in", async () => {
    const server = await withCopy();
    const w = openWindow(server, ELIN);
    await settle();
    await w.backend.storage!.choose("browser");
    w.close();

    const next = openWindow(server, ELIN);
    await settle();
    expect(next.shown.sessions).toEqual(["local"]);
    expect(next.shown.state).toMatchObject({ mode: "browser", signedIn: true });
  });

  it("goes to the account when somebody signs in, even from a chosen browser", async () => {
    const w = openWindow(usedAccount(), null);
    await settle();
    await w.backend.storage!.choose("browser");
    w.account.says(ELIN);
    await settle();
    expect(w.shown.session).toEqual(ELIN);
    expect(w.shown.settings).toMatchObject({ userName: "Elin" });
  });

  it("does not go to an account with nobody signed in", async () => {
    const w = openWindow(usedAccount(), null);
    await settle();
    await expect(w.backend.storage!.choose("account")).rejects.toThrow();
    expect(w.shown.session?.uid).toBe("local");
  });
});

describe("nothing is written to an account before it has been read", () => {
  it("waits for a slow first reading, with changes waiting", async () => {
    const server = await withCopy();
    const w = openWindow(server, ELIN, (account) => (account.reads = "slow"));
    await settle();
    await w.backend.saveSettings(ELIN.uid, { theme: "dark" });
    await w.backend.addTemplate("chat", draft("Ny", ELIN.uid));
    await settle();
    expect(w.account.sent).toEqual([]);
    expect(w.shown.settings).toMatchObject({ userName: "Elin", theme: "dark" });

    w.account.connect();
    await settle();
    expect(w.shown.state?.waiting).toBe(0);
    expect(server.settings.get(ELIN.uid)).toMatchObject({ userName: "Elin", theme: "dark", activeLayoutId: "2" });
    expect(server.lists.chat).toHaveLength(2);
  });

  it("writes nothing after a failed first reading, and recovers", async () => {
    const server = await withCopy();
    const w = openWindow(server, ELIN, (account) => (account.reads = "unreachable"));
    await settle();
    await w.backend.saveSettings(ELIN.uid, { userName: "Lin" });
    await settle();
    expect(w.account.sent).toEqual([]);
    // There is a copy, so nobody needs to be told.
    expect(w.shown.errors).toEqual([]);

    w.account.connect();
    await settle();
    expect(server.settings.get(ELIN.uid)).toMatchObject({ userName: "Lin", activeLayoutId: "2" });
  });

  it("says so when the account cannot be read and there is no copy", async () => {
    const server = usedAccount();
    const w = openWindow(server, ELIN, (account) => (account.reads = "unreachable"));
    await settle();
    expect(w.shown.errors).toHaveLength(1);
    expect(w.shown.settings).toBeNull();
    expect(w.account.sent).toEqual([]);
    // Neither the browser's content in its place nor a new account.
    expect(w.shown.session).toEqual(ELIN);
    expect(keysWith(`account:${ELIN.uid}`)).toEqual([]);

    w.account.connect();
    await settle();
    expect(w.shown.settings).toMatchObject({ userName: "Elin" });
    expect(server.taken).toEqual([]);
  });

  it("says so when the first reading never ends", async () => {
    vi.useFakeTimers();
    const w = openWindow(usedAccount(), ELIN, (account) => (account.reads = "slow"));
    await vi.advanceTimersByTimeAsync(FIRST_READ_LIMIT_MS - 1);
    expect(w.shown.errors).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(w.shown.errors).toHaveLength(1);
    expect(w.account.sent).toEqual([]);
  });

  it("says so when signed out with no copy left", async () => {
    const server = await withCopy();
    for (const key of keysWith(`account:${ELIN.uid}:`)) localStorage.removeItem(key);
    const w = openWindow(server, null);
    await settle();
    expect(w.shown.session).toEqual(ELIN);
    expect(w.shown.errors).toHaveLength(1);
  });

  it("writes nothing merely because the panel was opened", async () => {
    const server = await withCopy();
    const before = structuredClone([...server.settings]);
    const w = openWindow(server, ELIN);
    await settle();
    await w.backend.signOut!();
    w.account.says(ELIN);
    await settle();
    expect(server.taken).toEqual([]);
    expect([...server.settings]).toEqual(before);
  });

  it("refuses to create settings for an account that has not been read", async () => {
    const w = openWindow(usedAccount(), ELIN, (account) => (account.reads = "slow"));
    await settle();
    await expect(
      w.backend.createSettings(ELIN.uid, { copyConfig: {}, savedLayouts: {}, activeLayoutId: "1" })
    ).rejects.toThrow();
    w.account.connect();
    await settle();
    expect(w.shown.settings).toMatchObject({ userName: "Elin" });
    expect(w.account.sent).toEqual([]);
  });

  it("reads again after a new sign-in before sending", async () => {
    const server = await withCopy();
    const w = openWindow(server, ELIN);
    await settle();
    await w.backend.signOut!();
    await w.backend.saveSettings(ELIN.uid, { theme: "sj" });
    w.account.reads = "slow";
    w.account.says(ELIN);
    await settle();
    expect(w.account.sent).toEqual([]);

    w.account.connect();
    await settle();
    expect(server.settings.get(ELIN.uid)).toMatchObject({ theme: "sj", userName: "Elin" });
  });
});

describe("a new account", () => {
  it("gets everything the browser has, once", async () => {
    const server = new FakeServer();
    const w = openWindow(server, null);
    await settle();
    const id = await w.backend.addTemplate("chat", draft("Egen", "local"));
    await w.backend.saveSettings("local", {
      userName: "Kim",
      copyConfig: { notes: [button("own")] },
      chatTemplateOrder: [id],
    });
    w.account.says(ELIN);
    await settleNewAccount();

    const settings = server.settings.get(ELIN.uid)!;
    expect(settings).toMatchObject({ userName: "Kim", copyConfig: { notes: [button("own")] } });
    const chat = server.visible("chat", ELIN.uid);
    expect(chat).toHaveLength(standardCount + 1);
    expect(chat.every((t) => t.ownerId === ELIN.uid && t.visibility === "private")).toBe(true);
    // The order follows the template to its new id.
    const own = chat.find((t) => t.labelSE === "Egen")!;
    expect(own.id).not.toBe(id);
    expect(settings.chatTemplateOrder).toEqual([own.id]);
    // And the browser's own content is as it was.
    expect(stored("browser:settings").chatTemplateOrder).toEqual([id]);
    expect(w.shown.state?.waiting).toBe(0);

    const { length } = server.taken;
    w.close();
    openWindow(server, ELIN);
    await settle();
    expect(server.taken).toHaveLength(length);
  });

  it("gets the standard content if the browser was never used", async () => {
    const server = new FakeServer();
    const w = openWindow(server, ELIN);
    await settleNewAccount();
    expect(server.settings.get(ELIN.uid)).toMatchObject({ welcomed: false });
    expect(server.visible("chat", ELIN.uid)).toHaveLength(standardCount);
    expect(w.shown.chat).toHaveLength(standardCount);
  });

  it("is not started over what another computer has made of it meanwhile", async () => {
    // Started here, and the panel closed before any of it was sent.
    const server = new FakeServer();
    const w = openWindow(server, ELIN, (account) => (account.writes = "pending"));
    await settle();
    await w.backend.saveSettings(ELIN.uid, { theme: "light" });
    w.close();
    expect(server.settings.size).toBe(0);

    const theirs = { userName: "Elin", copyConfig: { ersattning: [button("mine")] } };
    server.settings.set(ELIN.uid, theirs);
    const again = openWindow(server, ELIN);
    await settleNewAccount();
    expect(server.settings.get(ELIN.uid)).toEqual({ ...theirs, theme: "light" });
    expect(again.shown.settings).toEqual({ ...theirs, theme: "light" });
    expect(again.shown.state?.waiting).toBe(0);
  });

  it("is started from the copy, ahead of older changes, if the server has lost its settings", async () => {
    const server = await withCopy();
    const out = openWindow(server, null);
    await settle();
    await out.backend.saveSettings(ELIN.uid, { theme: "dark" });
    out.close();
    server.settings.clear();

    openWindow(server, ELIN);
    await settle();
    expect(server.taken[0].change).toMatchObject({ type: "settings", starts: true });
    expect(server.settings.get(ELIN.uid)).toMatchObject({
      userName: "Elin",
      theme: "dark",
      copyConfig: { ersattning: [button("mine")] },
    });
  });
});

describe("an account without settings", () => {
  it("never gets a document with only the latest change in it", async () => {
    const server = await withCopy();
    server.settings.clear();
    // There is no room to note down that the account has to be started over.
    room.isFull = (_key, value) => value.includes('"starts":true');
    const w = openWindow(server, ELIN);
    await settle();
    await w.backend.saveSettings(ELIN.uid, { theme: "sj" });
    await settle();
    expect(server.settings.size).toBe(0);
    expect(w.shown.state?.waiting).toBe(1);

    room.isFull = () => false;
    server.changed();
    await settle(20);
    expect(server.settings.get(ELIN.uid)).toMatchObject({ theme: "sj", userName: "Elin", activeLayoutId: "2" });
    expect(w.shown.state?.waiting).toBe(0);
  });
});

describe("the first time an account meets a browser with content", () => {
  it("lets the account win, and adds only what it lacks", async () => {
    const server = usedAccount();
    const w = openWindow(server, null);
    await settle();
    await w.backend.saveSettings("local", { userName: "Kim", copyConfig: { notes: [button("local")] } });
    await w.backend.addTemplate("chat", draft("Egen", "local", { visibility: "public" }));
    // The same texts as one in the account.
    await w.backend.addTemplate("chat", draft("Hej", "local"));
    const before = [stored("browser:settings"), stored("browser:chatTemplates")];

    w.account.says(ELIN);
    await settle();
    expect(w.shown.settings).toMatchObject({ userName: "Elin", copyConfig: { notes: [button("note")] } });
    expect(labels(w.shown.chat)).toEqual(["Hej", "Egen"]);
    expect(labels(w.shown.templates)).toEqual(["Brev"]);
    expect(server.taken).toHaveLength(1);
    expect(server.lists.chat[1]).toMatchObject({ labelSE: "Egen", ownerId: ELIN.uid, visibility: "private" });
    expect([stored("browser:settings"), stored("browser:chatTemplates")]).toEqual(before);
  });

  it("does it once, also when it is cut short", async () => {
    const server = usedAccount();
    const w = openWindow(server, null);
    await settle();
    await w.backend.addTemplate("chat", draft("Egen", "local"));
    w.account.writes = "pending";
    w.account.says(ELIN);
    await settle();
    // As if the page had closed just before the settings, which are written last.
    w.close();
    localStorage.removeItem(`sjwizard:account:${ELIN.uid}:settings`);

    const again = openWindow(server, ELIN);
    await settle();
    expect(labels(again.shown.chat)).toEqual(["Hej", "Egen"]);
    expect(server.lists.chat).toHaveLength(2);

    again.close();
    openWindow(server, ELIN);
    await settle();
    expect(server.lists.chat).toHaveLength(2);
  });
});

describe("changes on their way", () => {
  it("are sent one at a time, in order, and kept until the server has them", async () => {
    const server = usedAccount();
    const w = openWindow(server, ELIN);
    await settle();
    w.account.writes = "pending";
    await w.backend.addTemplate("chat", draft("A", ELIN.uid));
    await w.backend.addTemplate("chat", draft("B", ELIN.uid));
    await settle();
    expect(w.account.sent).toHaveLength(1);
    expect(w.shown.state?.waiting).toBe(2);

    w.account.connect();
    await settle();
    expect(server.lists.chat.map((t) => t.labelSE)).toEqual(["Hej", "A", "B"]);
    expect(w.shown.state?.waiting).toBe(0);
  });

  it("survive closing the panel", async () => {
    const server = await withCopy();
    const w = openWindow(server, ELIN);
    await settle();
    w.account.writes = "pending";
    const id = await w.backend.addTemplate("templates", draft("Nytt", ELIN.uid));
    await w.backend.removeTemplate("chat", "c1");
    await settle();
    w.close();

    const again = openWindow(server, ELIN);
    await settle();
    expect(server.lists.templates.map((t) => t.id)).toEqual(["t1", id]);
    expect(server.lists.chat).toEqual([]);
    expect(again.shown.state?.waiting).toBe(0);
  });

  it("go when the connection is back", async () => {
    const server = await withCopy();
    const w = openWindow(server, ELIN, (account) => (account.reads = "unreachable"));
    await settle();
    await w.backend.saveSettings(ELIN.uid, { theme: "sj" });
    w.account.reads = "answer";
    window.dispatchEvent(new Event("online"));
    await settle();
    expect(server.settings.get(ELIN.uid)).toMatchObject({ theme: "sj", userName: "Elin" });
  });

  it("stop at a sign-out, and all arrive after the next sign-in", async () => {
    const server = usedAccount();
    const w = openWindow(server, ELIN);
    await settle();
    w.account.writes = "pending";
    await w.backend.saveSettings(ELIN.uid, { theme: "sj" });
    await w.backend.addTemplate("chat", draft("A", ELIN.uid));
    await settle();
    expect(w.account.sent).toHaveLength(1);

    await w.backend.signOut!();
    w.account.connect();
    await settle();
    expect(server.taken).toEqual([]);
    expect(w.account.sent).toHaveLength(1);
    expect(w.shown.state).toMatchObject({ signedIn: false, waiting: 2 });

    w.account.says(ELIN);
    await settle();
    expect(w.shown.state).toMatchObject({ signedIn: true, waiting: 0 });
    expect(server.settings.get(ELIN.uid)).toMatchObject({ theme: "sj", userName: "Elin" });
    expect(labels(server.visible("chat", ELIN.uid))).toEqual(["Hej", "A"]);
  });

  it("never go to somebody else's account", async () => {
    const server = await withCopy();
    server.settings.set(OTHER.uid, { userName: "Other" });
    const w = openWindow(server, null);
    await settle();
    await w.backend.saveSettings(ELIN.uid, { userName: "Lin" });
    await w.backend.addTemplate("chat", draft("Elins", ELIN.uid));
    w.account.says(OTHER);
    await settle();
    expect(w.shown.session).toEqual(OTHER);
    expect(w.shown.settings).toMatchObject({ userName: "Other" });
    expect(server.taken).toEqual([]);

    w.account.says(ELIN);
    await settle();
    expect(server.settings.get(ELIN.uid)).toMatchObject({ userName: "Lin" });
    expect(server.settings.get(OTHER.uid)).toEqual({ userName: "Other" });
    expect(server.lists.chat.find((t) => t.labelSE === "Elins")).toMatchObject({ ownerId: ELIN.uid });
  });

  it("are kept when the server refuses them, without holding up the others", async () => {
    const server = usedAccount();
    const w = openWindow(server, ELIN);
    await settle();
    w.account.refuses = (change) => change.type === "settings";
    await w.backend.saveSettings(ELIN.uid, { theme: "sj" });
    await w.backend.addTemplate("chat", draft("A", ELIN.uid));
    await settle();
    expect(labels(server.visible("chat", ELIN.uid))).toEqual(["Hej", "A"]);
    expect(w.shown.state?.waiting).toBe(1);
    expect(w.shown.settings).toMatchObject({ theme: "sj" });
    // And it does not keep on asking.
    const { length } = w.account.sent;
    await settle();
    expect(w.account.sent).toHaveLength(length);
  });

  it("count as done when the template to remove is already gone", async () => {
    const server = await withCopy();
    const w = openWindow(server, null);
    await settle();
    await w.backend.removeTemplate("chat", "c1");
    server.lists.chat = [];
    w.account.refuses = (change) => change.type === "remove";
    w.account.says(ELIN);
    await settle();
    expect(w.shown.state?.waiting).toBe(0);
  });
});

describe("news from the account", () => {
  it("replaces the copy, but not what is still waiting", async () => {
    const server = usedAccount();
    const w = openWindow(server, ELIN);
    await settle();
    w.account.writes = "pending";
    await w.backend.saveSettings(ELIN.uid, { copyConfig: { ersattning: [button("new")] } });
    await w.backend.updateTemplate("chat", "c1", draft("Hejsan", ELIN.uid));
    const added = await w.backend.addTemplate("chat", draft("Ny", ELIN.uid));
    await w.backend.removeTemplate("templates", "t1");
    await settle();

    // Another computer, meanwhile.
    server.settings.set(ELIN.uid, {
      ...server.settings.get(ELIN.uid),
      userName: "Lin",
      copyConfig: { ersattning: [button("theirs")], notes: [button("theirs")] },
    });
    server.lists.chat.push({ id: "c2", ...draft("Deras", ELIN.uid) });
    server.changed();
    await settle();
    expect(w.shown.settings).toMatchObject({
      userName: "Lin",
      // Theirs is a button of its own, not another version of this one.
      copyConfig: { ersattning: [button("new"), button("theirs")], notes: [button("theirs")] },
    });
    expect(w.shown.chat?.map((t) => [t.id, t.labelSE])).toEqual([
      ["c1", "Hejsan"],
      ["c2", "Deras"],
      [added, "Ny"],
    ]);
    expect(w.shown.templates).toEqual([]);

    w.account.connect();
    await settle();
    expect(server.settings.get(ELIN.uid)).toEqual(w.shown.settings);
    expect(labels(server.visible("chat", ELIN.uid))).toEqual(["Hejsan", "Deras", "Ny"]);
    expect(server.lists.templates).toEqual([]);
  });

  it("brings back a template that was edited here and deleted elsewhere", async () => {
    const server = await withCopy();
    const w = openWindow(server, null);
    await settle();
    await w.backend.updateTemplate("chat", "c1", draft("Hejsan", ELIN.uid));
    server.lists.chat = [];
    w.account.says(ELIN);
    await settle();
    expect(server.lists.chat).toEqual([expect.objectContaining({ id: "c1", labelSE: "Hejsan", ownerId: ELIN.uid })]);
  });

  it("does not lose an edit made while an earlier one to the same thing is on its way", async () => {
    const server = usedAccount();
    const w = openWindow(server, ELIN);
    await settle();
    w.account.writes = "pending";
    await w.backend.updateTemplate("chat", "c1", draft("Ett", ELIN.uid));
    await settle();
    await w.backend.updateTemplate("chat", "c1", draft("Två", ELIN.uid));
    w.account.connect();
    await settle();
    expect(labels(server.visible("chat", ELIN.uid))).toEqual(["Två"]);
    expect(labels(w.shown.chat)).toEqual(["Två"]);
    expect(w.shown.state?.waiting).toBe(0);
  });
});

describe("switching between the account and the browser", () => {
  it("starts an unused browser from the account's content", async () => {
    const server = usedAccount();
    server.lists.chat.push({ id: "p1", ...draft("Allas", OTHER.uid, { visibility: "public" }) });
    const w = openWindow(server, ELIN);
    await settle();
    await w.backend.storage!.choose("browser");
    await settle();

    expect(w.shown.session?.uid).toBe("local");
    expect(w.shown.settings).toMatchObject({ userName: "Elin", copyConfig: { ersattning: [button("mine")] } });
    const [hej, allas] = w.shown.chat!;
    expect([hej.labelSE, hej.ownerId]).toEqual(["Hej", "local"]);
    expect([allas.labelSE, allas.ownerId]).toEqual(["Allas", OTHER.uid]);
    expect(w.shown.settings?.chatTemplateOrder).toEqual([hej.id]);

    await w.backend.saveSettings("local", { userName: "Kim" });
    await w.backend.storage!.choose("account");
    await settle();
    expect(w.shown.settings).toMatchObject({ userName: "Elin" });
    // And a browser that is in use is left as it is.
    await w.backend.storage!.choose("browser");
    await settle();
    expect(w.shown.settings).toMatchObject({ userName: "Kim" });
    expect(server.taken).toEqual([]);
  });

  it("puts a late call where it was meant to go", async () => {
    const server = usedAccount();
    const w = openWindow(server, ELIN);
    await settle();
    const { backend } = w;
    await backend.storage!.choose("browser");
    await settle();
    const settingsHere = stored("browser:settings");
    const chatHere = stored("browser:chatTemplates");

    // What a closing panel saves last, made for the account.
    await backend.saveSettings(ELIN.uid, { savedLayouts: { "1": [{ id: "chat" }] } });
    await backend.addTemplate("chat", draft("Sen", ELIN.uid));
    await backend.updateTemplate("templates", "t1", draft("Brevet", ELIN.uid));
    await backend.removeTemplate("chat", "c1");
    await settle();
    expect(stored("browser:settings")).toEqual(settingsHere);
    expect(stored("browser:chatTemplates")).toEqual(chatHere);
    expect(stored(`account:${ELIN.uid}:outbox`)).toHaveLength(4);
    expect(w.shown.state).toMatchObject({ mode: "browser", waiting: 0 });
    expect(server.taken).toEqual([]);

    await backend.storage!.choose("account");
    // And the other way around.
    await backend.saveSettings("local", { userName: "Kim" });
    await backend.addTemplate("chat", draft("Lokal", "local"));
    await backend.removeTemplate("chat", chatHere[0].id);
    await settle();
    expect(server.settings.get(ELIN.uid)).toMatchObject({ userName: "Elin", savedLayouts: { "1": [{ id: "chat" }] } });
    expect(labels(server.visible("chat", ELIN.uid))).toEqual(["Sen"]);
    expect(labels(server.visible("templates", ELIN.uid))).toEqual(["Brevet"]);
    expect(stored("browser:settings").userName).toBe("Kim");
    expect(stored("browser:chatTemplates").map((t: Plain) => t.labelSE)).toEqual(["Lokal"]);
  });

  it("takes other windows along", async () => {
    const server = usedAccount();
    const a = openWindow(server, ELIN);
    const b = openWindow(server, ELIN);
    await settle();
    await a.backend.storage!.choose("browser");
    await settle();
    expect(b.shown.session?.uid).toBe("local");
    expect(b.shown.state?.mode).toBe("browser");
  });
});

describe("two windows", () => {
  it("share one sync, and the other takes over when the first closes", async () => {
    const server = usedAccount();
    const a = openWindow(server, ELIN);
    const b = openWindow(server, ELIN);
    await settle();
    expect(b.shown.settings).toMatchObject({ userName: "Elin" });

    await b.backend.saveSettings(ELIN.uid, { theme: "sj" });
    await settle();
    expect(a.shown.settings).toMatchObject({ theme: "sj" });
    expect(server.settings.get(ELIN.uid)).toMatchObject({ theme: "sj" });
    expect([a.account.sent.length, b.account.sent.length]).toEqual([1, 0]);

    a.account.writes = "pending";
    await a.backend.saveSettings(ELIN.uid, { userName: "Lin" });
    await settle();
    expect(b.shown.state?.waiting).toBe(1);
    a.close();
    await settle();
    expect(server.settings.get(ELIN.uid)).toMatchObject({ userName: "Lin", theme: "sj" });
    expect(b.shown.state?.waiting).toBe(0);
  });

  it("do not let the second send before it has read the account itself", async () => {
    const server = await withCopy();
    const a = openWindow(server, ELIN, (account) => (account.writes = "pending"));
    const b = openWindow(server, ELIN, (account) => (account.reads = "slow"));
    await settle();
    await a.backend.saveSettings(ELIN.uid, { theme: "sj" });
    await settle();
    expect(a.account.sent).toHaveLength(1);
    a.close();
    await settle();
    expect(b.account.sent).toEqual([]);

    b.account.connect();
    await settle();
    expect(server.settings.get(ELIN.uid)).toMatchObject({ theme: "sj", userName: "Elin" });
  });

  it("end up the same without Web Locks", async () => {
    restore();
    restore = useFakeBrowser({ locks: false });
    const server = usedAccount();
    const a = openWindow(server, ELIN);
    const b = openWindow(server, ELIN);
    await settle();
    await Promise.all([
      a.backend.saveSettings(ELIN.uid, { theme: "sj" }),
      b.backend.saveSettings(ELIN.uid, { copyConfig: { ticket: [button("b")] } }),
      b.backend.addTemplate("chat", draft("B", ELIN.uid)),
    ]);
    await settle();
    expect(server.settings.get(ELIN.uid)).toMatchObject({
      theme: "sj",
      userName: "Elin",
      copyConfig: { ersattning: [button("mine")], ticket: [button("b")] },
    });
    expect(labels(server.visible("chat", ELIN.uid))).toEqual(["Hej", "B"]);
    expect(a.shown.settings).toEqual(b.shown.settings);
    expect(b.shown.state?.waiting).toBe(0);
  });
});

describe("a save that cannot be stored", () => {
  it("rejects, and leaves neither a change showing nor one waiting", async () => {
    const w = openWindow(await withCopy(), null);
    await settle();
    room.isFull = (key) => key.endsWith(":chatTemplates");
    await expect(w.backend.addTemplate("chat", draft("Ny", ELIN.uid))).rejects.toThrow("full");
    await settle();
    expect(labels(w.shown.chat)).toEqual(["Hej"]);
    expect(w.shown.state?.waiting).toBe(0);
  });
});

// A list of buttons is stored whole. The last computer to save must not be the
// only one whose buttons are left.
describe("buttons changed on two computers", () => {
  const buttonsOn = (server: FakeServer, list = "ersattning") =>
    ((server.settings.get(ELIN.uid)!.copyConfig as Plain)[list] as CustomButton[]).map((b) => b.label);
  const elsewhere = (server: FakeServer, buttons: CustomButton[]) => {
    const settings = server.settings.get(ELIN.uid)!;
    server.settings.set(ELIN.uid, { ...settings, copyConfig: { ...(settings.copyConfig as Plain), ersattning: buttons } });
  };
  const save = (w: ReturnType<typeof openWindow>, buttons: CustomButton[]) =>
    w.backend.saveSettings(ELIN.uid, { copyConfig: { ersattning: buttons } });

  it("are all there after signing in again", async () => {
    const server = await withCopy();
    const w = openWindow(server, null);
    await settle();
    await save(w, [button("mine"), button("made signed out")]);
    elsewhere(server, [button("mine"), button("made at home")]);

    w.account.says(ELIN);
    await settle();
    expect(buttonsOn(server)).toEqual(["mine", "made signed out", "made at home"]);
    expect((w.shown.settings!.copyConfig as Plain).ersattning).toEqual(
      (server.settings.get(ELIN.uid)!.copyConfig as Plain).ersattning
    );
    expect(buttonsOn(server, "notes")).toEqual(["note"]);
    expect(w.shown.state?.waiting).toBe(0);
  });

  it("stay removed where they were removed, and keep the newest wording", async () => {
    const server = await withCopy();
    elsewhere(server, [button("mine"), button("second")]);
    const before = openWindow(server, ELIN);
    await settle();
    before.close();

    const w = openWindow(server, null);
    await settle();
    // Here: "mine" goes. At home: "second" gets another text, and "third" is new.
    await save(w, [button("second")]);
    elsewhere(server, [button("mine"), { ...button("second"), template: "@Beslut" }, button("third")]);

    w.account.says(ELIN);
    await settle();
    expect(buttonsOn(server)).toEqual(["second", "third"]);
    expect(((server.settings.get(ELIN.uid)!.copyConfig as Plain).ersattning as CustomButton[])[0].template).toBe("@Beslut");
  });
});

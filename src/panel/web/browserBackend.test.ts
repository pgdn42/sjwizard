// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UserSettings } from "../../types";
import type { PanelTemplate, TemplateDraft } from "../ports";
import { standardSettings, standardTemplates } from "../standard";
import { createBrowserBackend } from "./browserBackend";

// A second backend on the same storage stands in for a second window. Storage
// events only reach the windows that did not write, so the tests send them.

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const draft = (label: string, over: Partial<TemplateDraft> = {}): TemplateDraft => ({
  ownerId: "local",
  visibility: "private",
  labelSE: label,
  contentSE: `${label} text`,
  labelEN: "",
  contentEN: "",
  ...over,
});
const told = (key: string | null) => window.dispatchEvent(new StorageEvent("storage", { key }));
const keys = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!);

const stops: (() => void)[] = [];
/** The backend as useSettings and useTemplates use it. */
function open() {
  const backend = createBrowserBackend("web");
  const shown = {
    settings: [] as (Partial<UserSettings> | null)[],
    chat: null as PanelTemplate[] | null,
    templates: null as PanelTemplate[] | null,
  };
  stops.push(
    backend.watchSettings(
      "local",
      (settings) => {
        shown.settings.push(settings);
        if (!settings) void backend.createSettings("local", standardSettings("web"));
      },
      () => {}
    ),
    backend.watchTemplates("chat", "local", (chat) => (shown.chat = chat)),
    backend.watchTemplates("templates", "local", (templates) => (shown.templates = templates))
  );
  return { backend, shown };
}

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("the first use", () => {
  it("starts with the standard content, all of it under sjwizard:", async () => {
    const { shown } = open();
    await settle();
    expect(shown.settings).toEqual([null, standardSettings("web")]);
    expect(shown.chat?.map((t) => t.labelSE)).toEqual(standardTemplates("chat", "").map((t) => t.labelSE));
    expect(shown.templates).toHaveLength(standardTemplates("templates", "").length);
    expect(keys().every((key) => key.startsWith("sjwizard:"))).toBe(true);
  });

  it("happens once: deleted standard templates stay deleted", async () => {
    const first = open();
    await settle();
    for (const { id } of first.shown.chat!) await first.backend.removeTemplate("chat", id);
    const second = open();
    await settle();
    expect(second.shown.chat).toEqual([]);
    expect(second.shown.settings).toEqual([standardSettings("web")]);
  });

  it("has one fixed session and no signing in", async () => {
    const backend = createBrowserBackend("web");
    const onSession = vi.fn();
    backend.watchSession(onSession);
    const cancelled = vi.fn();
    backend.watchSession(cancelled)();
    await settle();
    expect(onSession.mock.calls).toEqual([[{ uid: "local", email: null }]]);
    expect(cancelled).not.toHaveBeenCalled();
    expect([backend.SignIn, backend.signOut, backend.storage]).toEqual([undefined, undefined, undefined]);
  });
});

describe("settings", () => {
  it("are merged as Firestore merges: maps key by key, the rest replaced", async () => {
    const { backend, shown } = open();
    await settle();
    await backend.saveSettings("local", {
      copyConfig: { notes: [] },
      layoutNames: { "2": "Kväll" },
      savedLayouts: { "1": [{ id: "chat", bodyHeight: undefined }] },
      chatTemplateOrder: ["b", "a"],
      userName: undefined,
    });
    await settle();
    const before = standardSettings("web");
    expect(shown.settings.at(-1)).toEqual({
      ...before,
      copyConfig: { ...before.copyConfig, notes: [] },
      layoutNames: { ...before.layoutNames, "2": "Kväll" },
      savedLayouts: { ...before.savedLayouts, "1": [{ id: "chat" }] },
      chatTemplateOrder: ["b", "a"],
    });
  });

  it("lose nothing to an empty map", async () => {
    const { backend, shown } = open();
    await settle();
    await backend.saveSettings("local", { copyConfig: {}, savedLayouts: {}, theme: "sj" });
    await settle();
    expect(shown.settings.at(-1)).toEqual({ ...standardSettings("web"), theme: "sj" });
  });

  it("build on what another window has saved since", async () => {
    const [a, b] = [open(), open()];
    await settle();
    await a.backend.saveSettings("local", { layoutNames: { "1": "Dag" } });
    await b.backend.saveSettings("local", { layoutNames: { "2": "Kväll" } });
    told("sjwizard:settings");
    await settle();
    expect(a.shown.settings.at(-1)?.layoutNames).toEqual({ "1": "Dag", "2": "Kväll" });
    expect(b.shown.settings.at(-1)).toEqual(a.shown.settings.at(-1));
  });

  it("are not created twice over", async () => {
    const { backend, shown } = open();
    await settle();
    await backend.saveSettings("local", { userName: "Elin" });
    // A window that was told "none yet" a moment ago.
    await createBrowserBackend("web").createSettings("local", standardSettings("web"));
    await settle();
    expect(shown.settings.at(-1)?.userName).toBe("Elin");
  });
});

describe("templates", () => {
  it("are added, changed and removed, here and in the other window", async () => {
    const [a, b] = [open(), open()];
    await settle();
    const id = await a.backend.addTemplate("chat", { ...draft("Ny", { triggersSE: ["ny"] }), id: "x" } as TemplateDraft);
    told("sjwizard:chatTemplates");
    await settle();
    expect(id).not.toBe("x");
    expect(b.shown.chat?.at(-1)).toEqual({ id, ...draft("Ny", { triggersSE: ["ny"] }) });

    await b.backend.updateTemplate("chat", id, draft("Nyare"));
    told("sjwizard:chatTemplates");
    await settle();
    expect(a.shown.chat?.at(-1)).toMatchObject({ id, labelSE: "Nyare", triggersSE: ["ny"] });

    await a.backend.removeTemplate("chat", id);
    await settle();
    expect(a.shown.chat?.some((t) => t.id === id)).toBe(false);
  });

  it("stop arriving when nobody watches", async () => {
    const backend = createBrowserBackend("web");
    const onTemplates = vi.fn();
    const stop = backend.watchTemplates("chat", "local", onTemplates);
    await settle();
    onTemplates.mockClear();
    stop();
    await backend.addTemplate("chat", draft("Ny"));
    told("sjwizard:chatTemplates");
    await settle();
    expect(onTemplates).not.toHaveBeenCalled();
  });
});

describe("storage that does not work", () => {
  it.each([["{oops"], ["[]"], ["null"]])("sets broken settings aside and starts over: %s", async (raw) => {
    localStorage.setItem("sjwizard:settings", raw);
    const { backend, shown } = open();
    await settle();
    expect(shown.settings).toEqual([null, standardSettings("web")]);
    const aside = keys().filter((key) => key.startsWith("sjwizard:broken:settings:"));
    expect(aside.map((key) => localStorage.getItem(key))).toEqual([raw]);

    await backend.saveSettings("local", { userName: "Elin" });
    await settle();
    expect(shown.settings.at(-1)?.userName).toBe("Elin");
  });

  it("goes back to the last readable value if it breaks in use", async () => {
    const { shown } = open();
    await settle();
    localStorage.setItem("sjwizard:settings", "{oops");
    told("sjwizard:settings");
    await settle();
    expect(shown.settings.at(-1)).toEqual(standardSettings("web"));
    expect(JSON.parse(localStorage.getItem("sjwizard:settings")!)).toEqual(standardSettings("web"));
  });

  it("does not write over a broken value it could not keep", async () => {
    localStorage.setItem("sjwizard:templates", "{oops");
    const { setItem } = Storage.prototype;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      if (key.includes("broken")) throw new DOMException("full", "QuotaExceededError");
      setItem.call(this, key, value);
    });
    const { backend, shown } = open();
    await settle();
    expect(shown.templates).toHaveLength(standardTemplates("templates", "").length);
    await expect(backend.addTemplate("templates", draft("Ny"))).rejects.toThrow("no room to keep it");
    expect(localStorage.getItem("sjwizard:templates")).toBe("{oops");
  });

  it.each([
    ["is blocked", () => vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    })],
    ["is full", () => vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    })],
  ])("shows the standard content and rejects every save when it %s", async (_case, breakIt) => {
    breakIt();
    const { backend, shown } = open();
    await settle();
    // Never null: the panel would answer by storing some, and get nowhere.
    expect(shown.settings).not.toContain(null);
    expect(shown.settings.at(-1)).toEqual(standardSettings("web"));
    const ids = shown.chat!.map((t) => t.id);
    expect(ids).toHaveLength(standardTemplates("chat", "").length);

    await expect(backend.saveSettings("local", { theme: "sj" })).rejects.toThrow();
    await expect(backend.addTemplate("chat", draft("Ny"))).rejects.toThrow();
    await expect(backend.removeTemplate("chat", ids[0])).rejects.toThrow();
    told("sjwizard:chatTemplates");
    await settle();
    // Nothing changed, and nothing has a new id.
    expect(shown.chat!.map((t) => t.id)).toEqual(ids);
  });
});

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FormData } from "../../types";
import type { Platform } from "../ports";

type Tab = { id: number; active: boolean };
type Listener = (message: unknown) => unknown;

/** A Chrome with these tabs; a tab without an answer has no content script in it. */
function fakeChrome(tabs: Tab[], answers: Record<number, unknown> = {}) {
  const sent: [number, unknown][] = [];
  const queries: unknown[] = [];
  const listeners = new Set<Listener>();
  const runtime = {
    lastError: undefined as { message: string } | undefined,
    getManifest: () => ({ version: "2.0.0" }),
    getURL: (path: string) => `chrome-extension://id/${path}`,
    onMessage: {
      addListener: (listener: Listener) => listeners.add(listener),
      removeListener: (listener: Listener) => listeners.delete(listener),
    },
  };
  vi.stubGlobal("chrome", {
    runtime,
    windows: { create: vi.fn() },
    tabs: {
      create: vi.fn(),
      query: (which: unknown, callback: (found: Tab[]) => void) => {
        queries.push(which);
        callback(tabs);
      },
      sendMessage: (id: number, message: unknown, callback: (answer?: unknown) => void) => {
        sent.push([id, message]);
        if (!(id in answers)) runtime.lastError = { message: "Could not establish connection." };
        callback(answers[id]);
        runtime.lastError = undefined;
      },
    },
  });
  return { sent, queries, listeners };
}

/** The platform looks at `chrome` once, when it is loaded. */
async function load(): Promise<Platform> {
  vi.resetModules();
  return (await import("./chromePlatform")).chromePlatform;
}

beforeEach(() => {
  vi.stubGlobal("open", vi.fn());
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("insertIntoChat", () => {
  it("is true only when the chat confirms it", async () => {
    const { sent } = fakeChrome([{ id: 1, active: false }, { id: 2, active: true }], { 2: { success: true } });
    const platform = await load();
    expect(await platform.insertIntoChat!("Hej")).toBe(true);
    expect(sent).toEqual([[2, { type: "INSERT_CHAT_TEXT", payload: "Hej" }]]);
  });

  it.each([
    ["no chat is open", [], {}],
    ["the tab does not answer", [{ id: 1, active: true }], {}],
    ["there is no reply box", [{ id: 1, active: true }], { 1: { success: false } }],
    ["the answer is something else", [{ id: 1, active: true }], { 1: "ok" }],
  ])("is false when %s", async (_case, tabs, answers) => {
    fakeChrome(tabs, answers);
    expect(await (await load()).insertIntoChat!("Hej")).toBe(false);
  });
});

describe("siebel", () => {
  it("switches the reading in the active tab on and off", async () => {
    const { sent, queries } = fakeChrome([{ id: 3, active: true }]);
    const platform = await load();
    platform.siebel!.setEnabled(true);
    platform.siebel!.setEnabled(false);
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(queries[0]).toEqual({ active: true, currentWindow: true });
    expect(sent.map(([, message]) => message)).toEqual([
      { type: "TOGGLE_EXTRACTION", payload: true },
      { type: "TOGGLE_EXTRACTION", payload: false },
    ]);
  });

  it("hands over a case read from the page, and nothing else", async () => {
    const { listeners } = fakeChrome([]);
    const platform = await load();
    const onForms = vi.fn<(update: (forms: FormData) => FormData) => void>();
    const stop = platform.siebel!.listen(onForms);
    const [listener] = listeners;
    listener({ type: "SOMETHING_ELSE" });
    listener(null);
    expect(onForms).not.toHaveBeenCalled();

    // Anything else than undefined would tell Chrome that an answer is coming.
    expect(listener({ type: "EXTRACTED_VALUES", payload: { caseType: "RTG", caseNumber: "1-1" } })).toBeUndefined();
    const forms = { ersattning: { caseNumber: "", subCases: [] }, merkostnader: { subCases: [] }, ticket: {} };
    expect(onForms.mock.calls[0][0](forms as unknown as FormData).ersattning.caseNumber).toBe("1-1");

    stop();
    expect(listeners.size).toBe(0);
  });
});

describe("windows and links", () => {
  it.each([
    ["sj.se/trafik", "https://sj.se/trafik"],
    [" HTTP://intern/1-2 ", "HTTP://intern/1-2"],
    ["javascript:alert(1)", "https://javascript:alert(1)"],
  ])("opens %s as %s", async (typed, address) => {
    fakeChrome([]);
    (await load()).openLink(typed);
    expect(window.open).toHaveBeenCalledWith(address, "", "width=1350,height=1000,screenX=0,screenY=500");
  });

  it("opens the map and the history, and knows its version", async () => {
    fakeChrome([]);
    const platform = await load();
    platform.openMap!();
    platform.openHistory!();
    expect(chrome.windows.create).toHaveBeenCalledWith(
      expect.objectContaining({ url: "chrome-extension://id/tågkarta.pdf", type: "popup" })
    );
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: "chrome-extension://id/history.html" });
    expect(platform.version).toBe("2.0.0");
  });

  it("offers nothing it cannot do when opened as a plain tab", async () => {
    vi.stubGlobal("chrome", {});
    expect(Object.keys(await load()).sort()).toEqual(["kind", "openLink"]);
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { ComposerError, cxoneTab } from "./cxoneTab";

// No DOM in here: the bridge is which tab a message goes to and how an answer,
// or the lack of one, comes back. chrome.tabs is a fake that records every
// message and answers from a per-tab script, the way Chrome calls back - with
// runtime.lastError set for the length of the callback when nothing answered.

type Tab = { id: number; active: boolean };
type Answer = unknown | "no-receiver";

const fakeChrome = (tabs: Tab[], answers: Record<number, Answer | ((m: unknown) => Answer)>) => {
  const sent: Array<{ tabId: number; message: unknown }> = [];
  const queries: unknown[] = [];
  const runtime: { lastError?: { message: string } } = {};
  const api = {
    runtime,
    tabs: {
      query: (info: unknown, callback: (tabs: Tab[]) => void) => {
        queries.push(info);
        setTimeout(() => callback(tabs), 0);
      },
      sendMessage: (tabId: number, message: unknown, callback: (response?: unknown) => void) => {
        sent.push({ tabId, message });
        setTimeout(() => {
          const scripted = answers[tabId];
          const answer = typeof scripted === "function" ? scripted(message) : scripted;
          if (answer === "no-receiver" || answer === undefined) {
            runtime.lastError = { message: "Could not establish connection." };
            callback(undefined);
            runtime.lastError = undefined;
            return;
          }
          callback(answer);
        }, 0);
      },
    },
  };
  vi.stubGlobal("chrome", api);
  return { sent, queries };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The reason a rejection carries, or a failure if it carried none. */
const reasonOf = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ComposerError);
    return (error as ComposerError).reason;
  }
  throw new Error("expected a rejection");
};

describe("read", () => {
  it("reads from the active CXone tab and hands back its id", async () => {
    const { sent, queries } = fakeChrome(
      [
        { id: 3, active: false },
        { id: 7, active: true },
      ],
      { 7: { success: true, text: "Hej!\nRad två", contactNo: "709359278306" } }
    );

    await expect(cxoneTab.read()).resolves.toEqual({
      tabId: 7,
      contactNo: "709359278306",
      text: "Hej!\nRad två",
    });
    expect(queries).toEqual([{ url: "*://*.nicecxone.com/*" }]);
    expect(sent).toEqual([{ tabId: 7, message: { type: "READ_CHAT_TEXT" } }]);
  });

  it("falls back to the first CXone tab when none is active", async () => {
    const { sent } = fakeChrome(
      [
        { id: 3, active: false },
        { id: 7, active: false },
      ],
      { 3: { success: true, text: "", contactNo: null } }
    );

    await expect(cxoneTab.read()).resolves.toEqual({ tabId: 3, contactNo: null, text: "" });
    expect(sent[0].tabId).toBe(3);
  });

  it("rejects no-tab with no CXone tab open", async () => {
    const { sent } = fakeChrome([], {});
    expect(await reasonOf(cxoneTab.read())).toBe("no-tab");
    expect(sent).toEqual([]);
  });

  it("rejects no-response when the tab does not answer", async () => {
    fakeChrome([{ id: 7, active: true }], { 7: "no-receiver" });
    expect(await reasonOf(cxoneTab.read())).toBe("no-response");
  });

  it("passes the content script's own refusals through", async () => {
    fakeChrome([{ id: 7, active: true }], { 7: { success: false, reason: "ambiguous" } });
    expect(await reasonOf(cxoneTab.read())).toBe("ambiguous");

    fakeChrome([{ id: 7, active: true }], { 7: { success: false, reason: "no-composer" } });
    expect(await reasonOf(cxoneTab.read())).toBe("no-composer");
  });

  it("reports no-tab where the extension APIs do not exist", async () => {
    vi.stubGlobal("chrome", undefined);
    expect(await reasonOf(cxoneTab.read())).toBe("no-tab");
  });
});

describe("replace", () => {
  const snapshot = { tabId: 3, contactNo: "709359278306", text: "gammalt" };

  it("sends to the snapshot's tab only, even when another CXone tab is active", async () => {
    const { sent, queries } = fakeChrome(
      [
        { id: 3, active: false },
        { id: 7, active: true },
      ],
      { 3: { success: true, text: "nytt" } }
    );

    await expect(cxoneTab.replace(snapshot, "nytt")).resolves.toEqual({
      success: true,
      text: "nytt",
    });
    expect(queries).toEqual([]);
    expect(sent).toEqual([
      {
        tabId: 3,
        message: {
          type: "REPLACE_CHAT_TEXT",
          payload: "nytt",
          expected: "gammalt",
          contactNo: "709359278306",
        },
      },
    ]);
  });

  it("returns the content script's refusal as its answer", async () => {
    fakeChrome([], { 3: { success: false, reason: "changed" } });
    await expect(cxoneTab.replace(snapshot, "nytt")).resolves.toEqual({
      success: false,
      reason: "changed",
    });
  });

  it("rejects no-response when the snapshot's tab is gone", async () => {
    fakeChrome([{ id: 7, active: true }], { 7: { success: true, text: "nytt" } });
    expect(await reasonOf(cxoneTab.replace(snapshot, "nytt"))).toBe("no-response");
  });
});

describe("insert", () => {
  it("sends the template click's own message to the CXone tab", async () => {
    const { sent } = fakeChrome([{ id: 7, active: true }], { 7: { success: true } });

    await expect(cxoneTab.insert("Hej!")).resolves.toBe(true);
    expect(sent).toEqual([{ tabId: 7, message: { type: "INSERT_CHAT_TEXT", payload: "Hej!" } }]);
  });

  it("resolves false, never rejects, when the insert did not happen", async () => {
    fakeChrome([{ id: 7, active: true }], { 7: { success: false } });
    await expect(cxoneTab.insert("Hej!")).resolves.toBe(false);

    fakeChrome([{ id: 7, active: true }], { 7: "no-receiver" });
    await expect(cxoneTab.insert("Hej!")).resolves.toBe(false);

    fakeChrome([], {});
    await expect(cxoneTab.insert("Hej!")).resolves.toBe(false);
  });
});

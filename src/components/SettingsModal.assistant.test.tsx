// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { UserSettings } from "../types";
import type { SjRagClient } from "../assist/types";
import { ASSIST_CONFIG_KEY } from "../assist/types";

// The Assistant tab is driven through the DOM with the real assistConfig
// module on top of a fake chrome, so what is checked is what reaches Chrome:
// the permission request, the storage.local write, and the order the two
// happen in. Only the sj-rag client is swapped, since a test must never reach
// the user's server.
const client = {
  health: vi.fn<SjRagClient["health"]>(),
  checkKey: vi.fn<SjRagClient["checkKey"]>(),
};
const createSjRagClient = vi.fn<(config: unknown) => SjRagClient>(
  () => client as unknown as SjRagClient
);
vi.mock("../assist/sjRagClient", async (importActual) => {
  const actual = await importActual<typeof import("../assist/sjRagClient")>();
  return { ...actual, createSjRagClient: (config: unknown) => createSjRagClient(config) };
});

import { SettingsModal } from "./SettingsModal";
import { AssistError } from "../assist/sjRagClient";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

// --- a fake chrome -----------------------------------------------------------

/** Every call that reaches Chrome, in order. */
let calls: string[];
let store: Record<string, unknown>;
let grantedOrigins: Set<string>;
/** What the next permission prompt answers. */
let promptAnswer: boolean;
let failWrites: boolean;
let syncArea: Record<string, ReturnType<typeof vi.fn>>;

function fakeChrome() {
  const listeners = () => ({ addListener: vi.fn(), removeListener: vi.fn() });
  syncArea = { get: vi.fn(), set: vi.fn(), remove: vi.fn() };
  return {
    storage: {
      local: {
        get: vi.fn(async (key: string) => {
          calls.push("storage.get");
          return key in store ? { [key]: store[key] } : {};
        }),
        set: vi.fn(async (items: Record<string, unknown>) => {
          calls.push("storage.set");
          if (failWrites) throw new Error("quota");
          Object.assign(store, items);
        }),
        remove: vi.fn(async (key: string) => {
          calls.push("storage.remove");
          delete store[key];
        }),
      },
      sync: syncArea,
      onChanged: listeners(),
    },
    permissions: {
      contains: vi.fn(async ({ origins }: { origins: string[] }) =>
        origins.every((o) => grantedOrigins.has(o))
      ),
      request: vi.fn(({ origins }: { origins: string[] }) => {
        calls.push("permissions.request " + origins.join(","));
        if (promptAnswer) origins.forEach((o) => grantedOrigins.add(o));
        return Promise.resolve(promptAnswer);
      }),
      onAdded: listeners(),
      onRemoved: listeners(),
    },
  };
}

// --- mounting and driving ------------------------------------------------------

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let onSave: ReturnType<typeof vi.fn>;
let confirmSpy: ReturnType<typeof vi.fn>;

const userSettings = { copyConfig: {} } as unknown as UserSettings;

beforeEach(() => {
  calls = [];
  store = {};
  grantedOrigins = new Set();
  promptAnswer = true;
  failWrites = false;
  onSave = vi.fn();
  confirmSpy = vi.fn(() => true);
  vi.stubGlobal("chrome", fakeChrome());
  vi.stubGlobal("confirm", confirmSpy);
  client.health.mockReset();
  client.checkKey.mockReset();
  createSjRagClient.mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function flush() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}

/** Opens Settings and switches to the Assistant tab. */
async function mountAssistantTab() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      createElement(SettingsModal, {
        isOpen: true,
        onClose: () => {},
        userSettings,
        onSave,
        currentUser: null,
        onLogout: () => {},
      })
    );
  });
  await click(button("Assistant"));
  await flush();
}

function button(text: string): HTMLButtonElement {
  const found = [...document.querySelectorAll("button")].find(
    (b) => b.textContent === text
  );
  if (!found) throw new Error("no button: " + text);
  return found;
}

const tab = () => document.querySelector<HTMLElement>(".assistant-settings-tab")!;
const urlInput = () =>
  document.querySelector<HTMLInputElement>('input[name="assistant-base-url"]')!;
const keyInput = () =>
  document.querySelector<HTMLInputElement>('input[name="assistant-api-key"]')!;
/** The tab's own Save, not the modal's Firestore one in the footer. */
const saveButton = () =>
  [...tab().querySelectorAll("button")].find((b) => b.textContent === "Save")!;
const message = () =>
  document.querySelector(".assistant-settings-message")?.textContent ?? null;

async function click(el: HTMLElement) {
  await act(async () => {
    el.click();
  });
}

async function typeInto(el: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function fill(url: string, key: string) {
  await typeInto(urlInput(), url);
  await typeInto(keyInput(), key);
}

// --- tests -----------------------------------------------------------------------

describe("SettingsModal Assistant tab", () => {
  it("loads the saved config into the fields, with the key masked until shown", async () => {
    store[ASSIST_CONFIG_KEY] = { baseUrl: "https://rag.example.ts.net", apiKey: "secret" };
    grantedOrigins.add("https://rag.example.ts.net/*");
    await mountAssistantTab();

    expect(urlInput().value).toBe("https://rag.example.ts.net");
    expect(keyInput().value).toBe("secret");
    expect(keyInput().type).toBe("password");
    await click(button("Show"));
    expect(keyInput().type).toBe("text");
    await click(button("Hide"));
    expect(keyInput().type).toBe("password");
    expect(tab().textContent).toContain("Chrome access granted");
  });

  it("asks Chrome for the origin inside the click, before saving to storage.local", async () => {
    await mountAssistantTab();
    await fill("  https://rag.example.ts.net/  ", " secret ");
    calls = [];

    // Clicked outside act: whatever Chrome sees synchronously is what ran
    // within the user gesture.
    saveButton().click();
    expect(calls[0]).toBe("permissions.request https://rag.example.ts.net/*");
    await flush();

    expect(calls).toEqual([
      "permissions.request https://rag.example.ts.net/*",
      "storage.set",
    ]);
    expect(store[ASSIST_CONFIG_KEY]).toEqual({
      baseUrl: "https://rag.example.ts.net",
      apiKey: "secret",
    });
    expect(urlInput().value).toBe("https://rag.example.ts.net");
    expect(message()).toBe("Saved.");
    expect(tab().textContent).toContain("Chrome access granted");
    expect(tab().textContent).not.toContain("Chrome access not granted");
  });

  it("still saves on a denial, and Grant access asks again", async () => {
    promptAnswer = false;
    await mountAssistantTab();
    await fill("http://127.0.0.1:8790", "secret");
    await click(saveButton());
    await flush();

    expect(store[ASSIST_CONFIG_KEY]).toEqual({
      baseUrl: "http://127.0.0.1:8790",
      apiKey: "secret",
    });
    expect(tab().textContent).toContain("Chrome access not granted");

    promptAnswer = true;
    calls = [];
    button("Grant access").click();
    expect(calls).toEqual(["permissions.request http://127.0.0.1:8790/*"]);
    await flush();
    expect(tab().textContent).not.toContain("Chrome access not granted");
    expect(tab().textContent).toContain("Chrome access granted");
  });

  it.each([
    ["an empty address", "", "Enter the sj-rag address."],
    ["something that isn't a URL", "rag.example", "That isn't a valid address"],
    // URL parses these, but the origin pattern would cover every site under them.
    ["a bare wildcard host", "https://*", "That isn't a valid address"],
    ["a wildcard subdomain", "https://*.ts.net", "That isn't a valid address"],
    ["an encoded wildcard", "https://%2A.ts.net", "That isn't a valid address"],
    ["plain http to a public host", "http://rag.example.ts.net", "Use https"],
    ["another protocol", "ftp://127.0.0.1", "Use https"],
    ["a path", "https://rag.example.ts.net/ask", "no path"],
    ["a query", "https://rag.example.ts.net/?x=1", "no path"],
    ["a login", "https://user:pw@rag.example.ts.net", "no path"],
  ])("refuses %s without asking Chrome or saving", async (_name, url, expected) => {
    await mountAssistantTab();
    await fill(url, "secret");
    calls = [];
    await click(saveButton());
    await flush();

    expect(message()).toContain(expected);
    expect(calls).toEqual([]);
    expect(store[ASSIST_CONFIG_KEY]).toBeUndefined();
  });

  it("refuses an empty key", async () => {
    await mountAssistantTab();
    await fill("https://rag.example.ts.net", "   ");
    calls = [];
    await click(saveButton());
    await flush();
    expect(message()).toBe("Enter the API key.");
    expect(calls).toEqual([]);
  });

  it("accepts http for localhost and strips the trailing slash", async () => {
    await mountAssistantTab();
    await fill("http://localhost:8790/", "secret");
    await click(saveButton());
    await flush();
    expect(store[ASSIST_CONFIG_KEY]).toEqual({
      baseUrl: "http://localhost:8790",
      apiKey: "secret",
    });
  });

  it("says so when the write fails", async () => {
    failWrites = true;
    await mountAssistantTab();
    await fill("https://rag.example.ts.net", "secret");
    await click(saveButton());
    await flush();
    expect(message()).toBe("Couldn't save the settings. Try again.");
    expect(tab().textContent).not.toContain("Chrome access");
  });

  it("Remove clears the config", async () => {
    store[ASSIST_CONFIG_KEY] = { baseUrl: "https://rag.example.ts.net", apiKey: "secret" };
    await mountAssistantTab();
    await click(button("Remove"));
    await flush();

    expect(confirmSpy).toHaveBeenCalled();
    expect(store[ASSIST_CONFIG_KEY]).toBeUndefined();
    expect(urlInput().value).toBe("");
    expect(keyInput().value).toBe("");
    expect(button("Remove").disabled).toBe(true);
  });

  describe("Test connection", () => {
    const runTest = async () => {
      await mountAssistantTab();
      await fill("https://rag.example.ts.net/", "secret");
      await click(button("Test connection"));
      await flush();
    };
    const health = () => document.querySelector(".assistant-settings-health")!.textContent;
    const key = () => document.querySelector(".assistant-settings-key")!.textContent;

    it("reports a current server and an accepted key, testing the typed values", async () => {
      grantedOrigins.add("https://rag.example.ts.net/*");
      client.health.mockResolvedValue({ ok: true, features: ["rephrase", "answerBody"] });
      client.checkKey.mockResolvedValue();
      await runTest();

      expect(createSjRagClient).toHaveBeenCalledWith({
        baseUrl: "https://rag.example.ts.net",
        apiKey: "secret",
      });
      expect(health()).toBe("Server: Server up (rephrase, answerBody).");
      expect(key()).toBe("API key: Key accepted.");
      expect(tab().textContent).not.toContain("may fail");
      // Testing saves nothing.
      expect(store[ASSIST_CONFIG_KEY]).toBeUndefined();
    });

    it("reports an outdated server and still checks the key", async () => {
      client.health.mockRejectedValue(
        new AssistError({ kind: "outdated-server", message: "sj-rag is running old code. Restart it to update it." })
      );
      client.checkKey.mockResolvedValue();
      await runTest();

      expect(health()).toContain("running old code");
      expect(key()).toBe("API key: Key accepted.");
    });

    it("reports a rejected key", async () => {
      client.health.mockResolvedValue({ ok: true, features: ["rephrase", "answerBody"] });
      client.checkKey.mockRejectedValue(
        new AssistError({ kind: "unauthorized", message: "sj-rag rejected the API key.", status: 401 })
      );
      await runTest();

      expect(health()).toContain("Server up");
      expect(key()).toBe("API key: sj-rag rejected the API key.");
    });

    it("skips the key check when the server can't be reached", async () => {
      client.health.mockRejectedValue(
        new AssistError({ kind: "unreachable", message: "Can't reach sj-rag. Is the server running?" })
      );
      await runTest();

      expect(health()).toContain("Can't reach sj-rag");
      expect(key()).toContain("Not checked");
      expect(client.checkKey).not.toHaveBeenCalled();
    });

    it("notes a missing Chrome grant for the typed address", async () => {
      client.health.mockResolvedValue({ ok: true, features: ["rephrase", "answerBody"] });
      client.checkKey.mockResolvedValue();
      await runTest();
      expect(tab().textContent).toContain("Chrome access isn't granted for this address yet");
    });

    it("refuses an invalid address without calling the server", async () => {
      await mountAssistantTab();
      await fill("http://rag.example.ts.net", "secret");
      await click(button("Test connection"));
      await flush();
      expect(message()).toContain("Use https");
      expect(createSjRagClient).not.toHaveBeenCalled();
    });
  });

  it("never goes near the Firestore settings path", async () => {
    await mountAssistantTab();
    await fill("https://rag.example.ts.net", "secret");
    await click(saveButton());
    await flush();
    client.health.mockResolvedValue({ ok: true, features: ["rephrase", "answerBody"] });
    client.checkKey.mockResolvedValue();
    await click(button("Test connection"));
    await flush();
    await click(button("Remove"));
    await flush();

    expect(onSave).not.toHaveBeenCalled();
    // The modal's own Save buttons stay disabled: nothing in internalSettings changed.
    const footer = document.querySelector(".modal-actions")!;
    const footerButtons = [...footer.querySelectorAll("button")];
    expect(footerButtons.find((b) => b.textContent === "Save")!.disabled).toBe(true);
    expect(footerButtons.find((b) => b.textContent === "Save & Close")!.disabled).toBe(true);
    // And no sync storage either - the key is per machine.
    for (const fn of Object.values(syncArea)) expect(fn).not.toHaveBeenCalled();
  });
});

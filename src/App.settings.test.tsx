// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { CopyConfig, CustomButton, UserSettings } from "./types";

// What survives in the userSettings doc. The panel once rendered the default
// settings while the real ones were still loading, and its own layout autosave
// then wrote those defaults over the agent's buttons and layouts. Everything
// here asserts on the stored doc, not on calls, because that is what was lost.

type Doc = Record<string, unknown>;

const fake = vi.hoisted(() => ({
  /** The stored doc; null when the user has none. */
  doc: null as Record<string, unknown> | null,
  /** Settled by the test: how the first read of the doc ends. */
  openGate: () => {},
  failGate: (() => {}) as (error: Error) => void,
  gate: Promise.resolve() as Promise<void>,
  listeners: new Set<() => void>(),
  authListener: null as ((user: unknown) => void) | null,
  modal: null as null | {
    userSettings: UserSettings;
    onSave: (changed: CopyConfig) => void;
  },
}));

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** setDoc(..., { merge: true }): maps merge key by key, arrays are replaced. */
function merge(target: Doc, patch: Doc): Doc {
  const out: Doc = { ...target };
  for (const [key, value] of Object.entries(patch)) {
    const isMap = (v: unknown): v is Doc =>
      typeof v === "object" && v !== null && !Array.isArray(v);
    out[key] = isMap(value) && isMap(out[key]) ? merge(out[key] as Doc, value) : value;
  }
  return out;
}

vi.mock("./services/firebase", () => ({ auth: {}, db: {} }));
vi.mock("firebase/auth", () => ({
  onAuthStateChanged: (_auth: unknown, listener: (user: unknown) => void) => {
    fake.authListener = listener;
    return () => {};
  },
  signOut: vi.fn(),
}));
vi.mock("./services/firestoreService", () => {
  const write = (next: Record<string, unknown>) => {
    fake.doc = clone(next);
    fake.listeners.forEach((notify) => notify());
  };
  return {
    onCollectionUpdate: () => () => {},
    onUserSettingsUpdate: (
      _uid: string,
      onData: (data: unknown) => void,
      onError: (error: Error) => void
    ) => {
      let live = true;
      const notify = () => live && onData(fake.doc && clone(fake.doc));
      fake.gate.then(
        () => {
          if (!live) return;
          fake.listeners.add(notify);
          notify();
        },
        (error: Error) => live && onError(error)
      );
      return () => {
        live = false;
        fake.listeners.delete(notify);
      };
    },
    createUserSettings: async (_uid: string, settings: Record<string, unknown>) => write(settings),
    updateUserSettings: async (_uid: string, patch: Record<string, unknown>) =>
      write(merge(fake.doc ?? {}, clone(patch))),
  };
});
vi.mock("./sync/autocompleteBridge", () => ({ mirrorChatTemplates: () => {} }));
vi.mock("./components/ChatModule", () => ({ ChatModule: () => null }));
vi.mock("./components/AssistantModule", () => ({ AssistantModule: () => null }));
vi.mock("./components/Templates", () => ({ Templates: () => null }));
vi.mock("./components/SettingsModal", () => ({
  SettingsModal: (props: NonNullable<typeof fake.modal>) => {
    fake.modal = props;
    return null;
  },
}));

import App from "./App";
import { defaultUserSettings } from "./data/defaultUserSettings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// --- layout jsdom does not do -------------------------------------------------

let observers: { callback: ResizeObserverCallback; target: Element | null }[] = [];

class FakeResizeObserver {
  private entry: (typeof observers)[number];
  constructor(callback: ResizeObserverCallback) {
    this.entry = { callback, target: null };
    observers.push(this.entry);
  }
  // Browsers report once on observe, without anything having been resized.
  observe(target: Element) {
    this.entry.target = target;
    setTimeout(() => this.report(), 0);
  }
  report() {
    if (!observers.includes(this.entry) || !this.entry.target) return;
    this.entry.callback(
      [{ target: this.entry.target } as ResizeObserverEntry],
      {} as ResizeObserver
    );
  }
  unobserve() {}
  disconnect() {
    observers = observers.filter((e) => e !== this.entry);
  }
}

// --- the agent's own settings -------------------------------------------------

const button = (id: string, label: string): CustomButton => ({
  id,
  label,
  icon: "CopyIcon",
  type: "copy",
  displayType: "text",
  template: label,
});

const mine: UserSettings = {
  copyConfig: {
    ersattning: [button("b1", "Min EVF-knapp")],
    ticket: [button("b2", "Min biljettknapp")],
  },
  savedLayouts: {
    "1": [{ id: "ticket", isCollapsed: false }],
    "2": [{ id: "notes", isCollapsed: false }],
    "3": [{ id: "ersattning", isCollapsed: false }],
  },
  layoutNames: { "1": "EVF", "2": "Chatt", "3": "MK" },
  activeLayoutId: "1",
};

const stored = () => fake.doc as unknown as UserSettings;

let panels: { host: HTMLElement; root: Root }[] = [];

async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    await vi.dynamicImportSettled();
  });
}

async function openPanel() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  panels.push({ host, root });
  await act(async () => root.render(<App />));
  await act(async () => fake.authListener?.({ uid: "u1", email: "a@b.se" }));
  return host;
}

const click = (host: HTMLElement, title: string) =>
  act(async () => {
    const target = host.querySelector<HTMLElement>(`[title="${title}"]`);
    if (!target) throw new Error(`no ${title} button`);
    target.click();
  });

/** Saves one more ticket button, through the settings modal that rendered last. */
const addTicketButton = (label: string) =>
  act(async () => {
    const { copyConfig } = fake.modal!.userSettings;
    fake.modal!.onSave({ ticket: [...(copyConfig.ticket ?? []), button("b3", label)] });
  });

beforeEach(() => {
  vi.useFakeTimers();
  fake.doc = clone(mine) as unknown as Doc;
  fake.listeners.clear();
  fake.gate = new Promise<void>((resolve, reject) => {
    fake.openGate = resolve;
    fake.failGate = reject;
  });
  fake.gate.catch(() => {});
  observers = [];
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  vi.stubGlobal("chrome", {
    runtime: { onMessage: { addListener: () => {}, removeListener: () => {} } },
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return this.style.height ? parseInt(this.style.height, 10) : 120;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => 400 });
});

afterEach(() => {
  panels.forEach(({ host, root }) => {
    act(() => root.unmount());
    host.remove();
  });
  panels = [];
  delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
  delete (HTMLElement.prototype as { offsetWidth?: number }).offsetWidth;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("the saved buttons and layouts", () => {
  it("survive a slow load", async () => {
    await openPanel();
    await wait(1500); // the settings take a moment to arrive
    fake.openGate();
    await wait(10_000);

    expect(stored().copyConfig).toEqual(mine.copyConfig);
    expect(stored().layoutNames).toEqual(mine.layoutNames);
    expect(Object.values(stored().savedLayouts).map((l) => l.map((m) => m.id))).toEqual([
      ["ticket"],
      ["notes"],
      ["ersattning"],
    ]);
  });

  it("survive a load that fails", async () => {
    const host = await openPanel();
    fake.failGate(new Error("client is offline"));
    await wait(10_000);

    expect(stored()).toEqual(mine);
    expect(host.textContent).toContain("Couldn't load your buttons and layouts");
  });

  it("are created once for a user who has none", async () => {
    fake.doc = null;
    await openPanel();
    fake.openGate();
    await wait(5000);

    expect(stored()).toEqual(defaultUserSettings);
  });

  it("are stored when the panel closes right after a layout change", async () => {
    const host = await openPanel();
    fake.openGate();
    await wait(5000);

    await click(host, "Collapse");
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));

    expect(stored().savedLayouts["1"][0].isCollapsed).toBe(true);
  });

  it("keep a button saved right after a layout change", async () => {
    const host = await openPanel();
    fake.openGate();
    await wait(5000);

    await click(host, "Collapse");
    await addTicketButton("Ny knapp");
    await wait(5000);

    expect(stored().copyConfig.ticket?.map((b) => b.label)).toEqual(["Min biljettknapp", "Ny knapp"]);
    expect(stored().savedLayouts["1"][0].isCollapsed).toBe(true);
  });

  it("are not reverted by a second panel that was already open", async () => {
    const first = await openPanel();
    fake.openGate();
    await wait(5000);
    await openPanel();
    await wait(5000);

    // The second panel (its modal is the latest one rendered) saves a button...
    await addTicketButton("Ny knapp");
    await wait(5000);
    // ...and then something is collapsed in the first.
    await click(first, "Collapse");
    await wait(5000);

    expect(stored().copyConfig.ticket?.map((b) => b.label)).toEqual(["Min biljettknapp", "Ny knapp"]);
    expect(stored().savedLayouts["1"][0].isCollapsed).toBe(true);
  });
});

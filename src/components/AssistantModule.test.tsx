// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type {
  AssistStore,
  AssistStoreState,
  AssistTabState,
  RagAnswer,
  Thread,
  Turn,
} from "../assist/types";

// The module reads the saved address for its Grant access button; the store
// module (imported for useAssistStore) reads the rest. None of it may touch
// chrome here.
const config = vi.hoisted(() => ({
  current: null as { baseUrl: string; apiKey: string } | null,
  requestHostPermission: vi.fn<(url: string) => Promise<boolean>>(async () => true),
}));
vi.mock("../sync/assistConfig", () => ({
  getAssistConfig: vi.fn(async () => config.current),
  subscribeAssistConfig: vi.fn(() => () => {}),
  hasHostPermission: vi.fn(async () => false),
  subscribePermissions: vi.fn(() => () => {}),
  requestHostPermission: config.requestHostPermission,
}));

import { AssistantModule } from "./AssistantModule";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// --- the fake store ----------------------------------------------------------

function assistState(over: Partial<AssistTabState> = {}): AssistTabState {
  return {
    input: "",
    inputOrigin: "typed",
    grab: null,
    target: "sv",
    targetPinned: false,
    style: "polish",
    instruction: "",
    status: "idle",
    result: null,
    error: null,
    ...over,
  };
}

/**
 * A store that holds whatever state a test gives it and records every call.
 * `update` changes the state the way the real store would, re-rendering the
 * module through its subscription.
 */
function fakeStore(over: Partial<AssistStoreState> = {}) {
  let state: AssistStoreState = {
    tab: "rag",
    server: { status: "up" },
    threads: [],
    assist: assistState(),
    persistError: null,
    ...over,
  };
  const listeners = new Set<() => void>();
  let replaceable = false;

  const store = {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setTab: vi.fn(),
    checkServer: vi.fn(async () => {}),
    ask: vi.fn(),
    followUp: vi.fn(),
    stop: vi.fn(),
    rate: vi.fn(),
    clearThreads: vi.fn(),
    handoff: vi.fn(),
    setInput: vi.fn(),
    grab: vi.fn(async () => {}),
    setTarget: vi.fn(),
    setInstruction: vi.fn(),
    run: vi.fn(),
    retry: vi.fn(),
    clearAssist: vi.fn(),
    canReplace: vi.fn(() => replaceable),
    copyResult: vi.fn(async () => true),
    insertResult: vi.fn(async () => true),
    replaceDraft: vi.fn<AssistStore["replaceDraft"]>(async () => ({ success: true, text: "" })),
  } satisfies AssistStore;

  const update = (next: Partial<AssistStoreState>) =>
    act(() => {
      state = { ...state, ...next };
      listeners.forEach((l) => l());
    });

  return {
    store,
    update,
    setReplaceable(value: boolean) {
      replaceable = value;
    },
  };
}

function answer(over: Partial<RagAnswer> = {}): RagAnswer {
  return {
    id: "srv-1",
    answer: "Du kan få pengarna tillbaka.\n\nKällor:\n- https://www.sj.se/x",
    answerBody: "Du kan få **pengarna** tillbaka.",
    internalNote: null,
    sources: [],
    noSource: false,
    timing: { totalMs: 10 },
    ...over,
  };
}

function turn(over: Partial<Turn> = {}): Turn {
  return {
    id: "t1",
    question: "Hur får man återbetalning?",
    status: "done",
    result: answer(),
    askedAt: 1,
    ...over,
  };
}

function thread(id: string, turns: Turn[]): Thread {
  return { id, createdAt: 1, turns };
}

// --- rendering helpers -------------------------------------------------------

let host: HTMLDivElement;
let root: Root;
let writeText: ReturnType<typeof vi.fn>;
let alertSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  alertSpy = vi.fn();
  vi.stubGlobal("alert", alertSpy);
  config.current = null;
  config.requestHostPermission.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  // Errors are shown inline, never in an alert.
  expect(alertSpy).not.toHaveBeenCalled();
});

async function flush() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}

async function mount(store: AssistStore) {
  await act(async () => {
    root.render(createElement(AssistantModule, { store }));
  });
  await flush();
}

function button(text: string, scope: ParentNode = host): HTMLButtonElement {
  const found = [...scope.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
  if (!found) throw new Error("no button: " + text);
  return found;
}

const hasButton = (text: string, scope: ParentNode = host) =>
  [...scope.querySelectorAll("button")].some((b) => b.textContent?.trim() === text);

async function click(el: HTMLElement) {
  await act(async () => {
    el.click();
  });
  await flush();
}

async function typeInto(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function pressEnter(el: HTMLElement) {
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
}

const text = () => host.textContent ?? "";
const dot = () => host.querySelector<HTMLButtonElement>(".assistant-status-dot")!;

// --- module shell ------------------------------------------------------------

describe("AssistantModule shell", () => {
  it("shows the setup card when unconfigured, and no tab content", async () => {
    const { store } = fakeStore({ server: { status: "unconfigured" } });
    await mount(store);
    expect(host.querySelector(".assistant-card")?.textContent).toContain("Settings → Assistant");
    expect(host.querySelector(".assistant-rag")).toBeNull();
    expect(dot().className).toContain("assistant-status-unconfigured");
  });

  it("asks Chrome for the saved origin inside the Grant access click, then re-checks", async () => {
    config.current = { baseUrl: "https://rag.example.ts.net", apiKey: "k" };
    const { store } = fakeStore({ server: { status: "no-permission" } });
    await mount(store);

    const grant = button("Grant access");
    expect(grant.disabled).toBe(false);
    // Synchronously, in the click itself: an await first would lose the gesture.
    act(() => grant.click());
    expect(config.requestHostPermission).toHaveBeenCalledWith("https://rag.example.ts.net");
    await flush();
    expect(store.checkServer).toHaveBeenCalled();
  });

  it("does not re-check when Chrome denies the grant", async () => {
    config.current = { baseUrl: "https://rag.example.ts.net", apiKey: "k" };
    config.requestHostPermission.mockResolvedValueOnce(false);
    const { store } = fakeStore({ server: { status: "no-permission" } });
    await mount(store);
    await click(button("Grant access"));
    expect(store.checkServer).not.toHaveBeenCalled();
  });

  it("tells the agent to restart an outdated server", async () => {
    const { store } = fakeStore({ server: { status: "outdated", detail: "missing rephrase" } });
    await mount(store);
    expect(text()).toContain("Restart sj-rag to update it");
    await click(button("Check again"));
    expect(store.checkServer).toHaveBeenCalled();
  });

  it("shows a down server inline with its last error, and keeps the tab usable", async () => {
    const { store } = fakeStore({
      server: { status: "down", detail: "Couldn't reach sj-rag." },
      threads: [thread("th1", [turn()])],
    });
    await mount(store);
    expect(host.querySelector(".assistant-banner-error")?.textContent).toContain(
      "Couldn't reach sj-rag."
    );
    expect(host.querySelector(".assistant-thread")).not.toBeNull();
    expect(dot().title).toContain("Couldn't reach sj-rag.");
    await click(button("Retry"));
    expect(store.checkServer).toHaveBeenCalledTimes(1);
  });

  it("re-checks the server from the status dot", async () => {
    const { store } = fakeStore();
    await mount(store);
    expect(dot().title).toMatch(/up/);
    await click(dot());
    expect(store.checkServer).toHaveBeenCalled();
  });

  it("switches tabs through the store", async () => {
    const { store, update } = fakeStore();
    await mount(store);
    expect(host.querySelector(".assistant-rag")).not.toBeNull();
    await click(button("Assist"));
    expect(store.setTab).toHaveBeenCalledWith("assist");
    update({ tab: "assist" });
    expect(host.querySelector(".assistant-assist")).not.toBeNull();
    expect(button("Assist").className).toContain("active");
  });

  it("shows a banner when storage writes fail", async () => {
    const { store, update } = fakeStore();
    await mount(store);
    expect(host.querySelector(".assistant-banner-warn")).toBeNull();
    update({ persistError: "Couldn't save to Chrome storage." });
    expect(host.querySelector(".assistant-banner-warn")?.textContent).toContain(
      "Couldn't save to Chrome storage."
    );
  });
});

// --- RAG tab -----------------------------------------------------------------

describe("RAG tab", () => {
  it("renders a pending turn with its progress line and a Stop", async () => {
    const { store } = fakeStore({
      threads: [thread("th1", [turn({ status: "pending", result: undefined, progress: "Söker: återbetalning" })])],
    });
    await mount(store);
    expect(host.querySelector(".assistant-question")?.textContent).toBe("Hur får man återbetalning?");
    expect(host.querySelector(".assistant-progress")?.textContent).toContain("Söker: återbetalning");
    await click(button("Stop"));
    expect(store.stop).toHaveBeenCalledWith("t1");
  });

  it("renders the answer body, the internal note apart, and marks internal sources", async () => {
    const { store } = fakeStore({
      threads: [
        thread("th1", [
          turn({
            result: answer({
              internalNote: "Så hanterar vi det vanligtvis: kolla bokningen först.",
              sources: [
                { url: "https://www.sj.se/refund", title: "Återbetalning", internal: false },
                {
                  url: "https://swedish-rails-internal.cxoneexpert.ai/kb/1",
                  title: "Rutin",
                  internal: true,
                },
                { url: "javascript:alert(1)", title: "Bad", internal: false },
              ],
            }),
          }),
        ]),
      ],
    });
    await mount(store);

    const body = host.querySelector(".assistant-answer")!;
    expect(body.querySelector("strong")?.textContent).toBe("pengarna");
    // The sources block of the raw answer is never what is shown.
    expect(body.textContent).not.toContain("Källor");

    const note = host.querySelector(".assistant-internal-note")!;
    expect(note.textContent).toContain("Intern rutin");
    expect(note.textContent).toContain("kolla bokningen");

    const items = [...host.querySelectorAll(".assistant-sources li")];
    expect(items).toHaveLength(3);
    const link = items[0].querySelector("a")!;
    expect(link.getAttribute("href")).toBe("https://www.sj.se/refund");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(items[0].className).not.toContain("internal");
    expect(items[1].className).toContain("assistant-source-internal");
    expect(items[1].textContent).toContain("Intern");
    // A non-web address is shown, never linked.
    expect(items[2].querySelector("a")).toBeNull();
  });

  it("copies and hands over the answer body only", async () => {
    const { store } = fakeStore({ threads: [thread("th1", [turn()])] });
    await mount(store);
    await click(button("Copy"));
    expect(writeText).toHaveBeenCalledWith("Du kan få **pengarna** tillbaka.");
    await click(button("→ Assist"));
    expect(store.handoff).toHaveBeenCalledWith("t1");
  });

  it("hides Copy and → Assist when the answer has no body", async () => {
    const noBody = answer({ answerBody: undefined as unknown as string });
    const { store } = fakeStore({ threads: [thread("th1", [turn({ result: noBody })])] });
    await mount(store);
    expect(hasButton("Copy")).toBe(false);
    expect(hasButton("→ Assist")).toBe(false);
    // Rating still works; only the copy paths are gone.
    expect(hasButton("👍")).toBe(true);
    expect(text()).toContain("without a copy-safe body");
  });

  it("rates a done turn and shows the current rating", async () => {
    const { store } = fakeStore({ threads: [thread("th1", [turn({ rating: 1 })])] });
    await mount(store);
    const up = button("👍");
    expect(up.getAttribute("aria-pressed")).toBe("true");
    expect(button("👎").getAttribute("aria-pressed")).toBe("false");
    await click(button("👎"));
    expect(store.rate).toHaveBeenCalledWith("t1", -1);
  });

  it("shows an error turn inline", async () => {
    const { store } = fakeStore({
      threads: [
        thread("th1", [
          turn({ status: "error", result: undefined, error: { kind: "timeout", message: "sj-rag took too long." } }),
        ]),
      ],
    });
    await mount(store);
    expect(host.querySelector(".assistant-error")?.textContent).toBe("sj-rag took too long.");
  });

  it("sends a follow-up to its own thread, and locks it while a turn is pending", async () => {
    const { store, update } = fakeStore({
      threads: [thread("th1", [turn()]), thread("th2", [turn({ id: "t2", question: "Andra" })])],
    });
    await mount(store);

    const cards = host.querySelectorAll(".assistant-thread");
    const input = cards[1].querySelector<HTMLInputElement>(".assistant-follow-up")!;
    await typeInto(input, "Gäller det SJ Prio?");
    await click(button("Följ upp", cards[1]));
    expect(store.followUp).toHaveBeenCalledWith("th2", "Gäller det SJ Prio?");
    expect(input.value).toBe("");

    await typeInto(input, "Och med Enter?");
    await pressEnter(input);
    expect(store.followUp).toHaveBeenLastCalledWith("th2", "Och med Enter?");

    update({
      threads: [thread("th1", [turn(), turn({ id: "t3", status: "pending", result: undefined })])],
    });
    const card = host.querySelector(".assistant-thread")!;
    await typeInto(card.querySelector<HTMLInputElement>(".assistant-follow-up")!, "Mer?");
    expect(button("Följ upp", card).disabled).toBe(true);
  });

  it("starts a new thread from Ny fråga", async () => {
    const { store } = fakeStore();
    await mount(store);
    const box = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ny fråga"]')!;
    expect(button("Fråga").disabled).toBe(true);
    await typeInto(box, "Kan jag ta med hund?");
    await pressEnter(box);
    expect(store.ask).toHaveBeenCalledWith("Kan jag ta med hund?");
    expect(box.value).toBe("");
  });

  /**
   * A layout for the thread list, which jsdom does not have: the list is 100px
   * tall with 900px of content, each turn 50px tall at the given offset inside
   * it. Records every scrollTop the list is given, and spies on scrollIntoView,
   * which must never run - it would also scroll the side panel.
   */
  function fakeListLayout(turnTops: Record<string, number>) {
    const scrollTops = new WeakMap<Element, number>();
    const listScrolls: number[] = [];
    const scrollIntoView = vi.fn();
    const list = () => host.querySelector(".assistant-threads");
    (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView = scrollIntoView;
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get: () => 900 });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 100 });
    Object.defineProperty(HTMLElement.prototype, "scrollTop", {
      configurable: true,
      get(this: Element) {
        return scrollTops.get(this) ?? 0;
      },
      set(this: Element, value: number) {
        scrollTops.set(this, value);
        if (this === list()) listScrolls.push(value);
      },
    });
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const id = this.dataset.turnId;
      const offset = list() ? (scrollTops.get(list()!) ?? 0) : 0;
      const top = id !== undefined && id in turnTops ? turnTops[id] - offset : 0;
      return { top, height: id !== undefined ? 50 : 100 } as DOMRect;
    };
    return {
      scrollIntoView,
      listScrolls,
      /** Forgets the mount's scroll and puts the list back at its top. */
      reset() {
        listScrolls.length = 0;
        scrollTops.delete(list()!);
      },
      restore() {
        delete (HTMLElement.prototype as { scrollHeight?: unknown }).scrollHeight;
        delete (HTMLElement.prototype as { clientHeight?: unknown }).clientHeight;
        delete (HTMLElement.prototype as { scrollTop?: unknown }).scrollTop;
        delete (HTMLElement.prototype as { getBoundingClientRect?: unknown }).getBoundingClientRect;
        delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
      },
    };
  }

  it("scrolls the list to the newest turn when one is added", async () => {
    const layout = fakeListLayout({ t1: 0, t2: 300 });
    try {
      const { store, update } = fakeStore({ threads: [thread("th1", [turn()])] });
      await mount(store);
      layout.reset();
      update({ threads: [thread("th1", [turn()]), thread("th2", [turn({ id: "t2", askedAt: 2, status: "pending" })])] });
      // The least scroll that shows t2 (300..350) in a 100px list.
      expect(layout.listScrolls).toEqual([250]);
      // An answer landing in an existing turn does not yank the list.
      update({ threads: [thread("th1", [turn()]), thread("th2", [turn({ id: "t2", askedAt: 2 })])] });
      expect(layout.listScrolls).toEqual([250]);
      expect(layout.scrollIntoView).not.toHaveBeenCalled();
    } finally {
      layout.restore();
    }
  });

  it("scrolls to a new turn even when the budget evicts one in the same update", async () => {
    const layout = fakeListLayout({ t1: 0, t2: 60, t3: 400, t4: 0 });
    try {
      const { store, update } = fakeStore({
        threads: [thread("th1", [turn({ id: "t1", askedAt: 1 })]), thread("th2", [turn({ id: "t2", askedAt: 2 })])],
      });
      await mount(store);
      layout.reset();
      // The oldest thread goes as the new one comes: the turn count stays at two.
      update({
        threads: [
          thread("th2", [turn({ id: "t2", askedAt: 2 })]),
          thread("th3", [turn({ id: "t3", askedAt: 3, status: "pending", result: undefined })]),
        ],
      });
      expect(layout.listScrolls).toEqual([350]);

      // A follow-up in a thread at its turn cap: the oldest turn is cut as the
      // new one is added, and the list goes back up to the follow-up.
      update({
        threads: [
          thread("th2", [turn({ id: "t4", askedAt: 4, status: "pending", result: undefined })]),
          thread("th3", [turn({ id: "t3", askedAt: 3 })]),
        ],
      });
      expect(layout.listScrolls).toEqual([350, 0]);
      expect(layout.scrollIntoView).not.toHaveBeenCalled();
    } finally {
      layout.restore();
    }
  });

  it("opens the thread list at the newest thread on mount", async () => {
    const layout = fakeListLayout({ t1: 0, t2: 60 });
    try {
      const { store } = fakeStore({
        threads: [thread("th1", [turn({ id: "t1" })]), thread("th2", [turn({ id: "t2", askedAt: 2 })])],
      });
      await mount(store);
      expect(layout.listScrolls).toEqual([900]);
      // Only the list moves: nothing scrolls the side panel to this module.
      expect(layout.scrollIntoView).not.toHaveBeenCalled();
    } finally {
      layout.restore();
    }
  });

  it("does not pull the side panel to the module when saved threads arrive after mount", async () => {
    // The real store starts empty and unchecked; hydrate() reads the saved
    // threads only after the first subscribe, so they always land post-mount.
    const layout = fakeListLayout({ t1: 0, t2: 60 });
    try {
      const { store, update } = fakeStore({ server: { status: "unknown" }, threads: [] });
      await mount(store);
      layout.reset();
      update({ threads: [thread("th1", [turn({ id: "t1" })]), thread("th2", [turn({ id: "t2", askedAt: 2 })])] });
      expect(layout.scrollIntoView).not.toHaveBeenCalled();
      // The list itself opens at its end, as a fresh mount would.
      expect(layout.listScrolls).toEqual([900]);
    } finally {
      layout.restore();
    }
  });

  it("clears the threads only after the agent confirms", async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    const { store } = fakeStore({ threads: [thread("th1", [turn()])] });
    await mount(store);
    await click(button("Clear"));
    expect(confirm).toHaveBeenCalled();
    expect(store.clearThreads).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await click(button("Clear"));
    expect(store.clearThreads).toHaveBeenCalledTimes(1);
  });
});

// --- Assist tab ----------------------------------------------------------------

describe("Assist tab", () => {
  const result = {
    text: "Hej! Din resa är ombokad.",
    request: { input: "hej din resa ombokad", target: "sv" as const, style: "polish" as const, instruction: "", grabId: "g1" },
  };
  const grab = { tabId: 7, contactNo: "123", text: "hej din resa ombokad", grabId: "g1" };

  function assistStore(over: Partial<AssistTabState> = {}) {
    return fakeStore({ tab: "assist", assist: assistState(over) });
  }

  it("passes typing and the instruction to the store", async () => {
    const { store } = assistStore();
    await mount(store);
    await typeInto(host.querySelector<HTMLTextAreaElement>(".assistant-input")!, "hej");
    expect(store.setInput).toHaveBeenCalledWith("hej");
    await typeInto(host.querySelector<HTMLInputElement>(".assistant-instruction")!, "kortare");
    expect(store.setInstruction).toHaveBeenCalledWith("kortare");
  });

  it("runs Polish and the chips, disabled without text", async () => {
    const { store, update } = assistStore();
    await mount(store);
    expect(button("✨ Polish").disabled).toBe(true);
    update({ assist: assistState({ input: "hej" }) });
    await click(button("✨ Polish"));
    expect(store.run).toHaveBeenLastCalledWith("polish");
    await click(button("Shorter"));
    expect(store.run).toHaveBeenLastCalledWith("shorter");
    await click(button("Friendlier"));
    expect(store.run).toHaveBeenLastCalledWith("friendlier");
    await click(button("More formal"));
    expect(store.run).toHaveBeenLastCalledWith("formal");
    update({ assist: assistState({ input: "hej", status: "running" }) });
    expect(button("✨ Polish").disabled).toBe(true);
    expect(text()).toContain("Working");
  });

  it("shows the target, and whether the agent pinned it", async () => {
    const { store, update } = assistStore({ input: "Hello there", target: "en" });
    await mount(store);
    const group = host.querySelector(".assistant-target")!;
    expect(button("EN", group).getAttribute("aria-pressed")).toBe("true");
    expect(button("SE", group).getAttribute("aria-pressed")).toBe("false");
    expect(group.className).not.toContain("pinned");
    expect(group.textContent).not.toContain("pinned");

    await click(button("SE", group));
    expect(store.setTarget).toHaveBeenCalledWith("sv");
    update({ assist: assistState({ input: "Hello there", target: "sv", targetPinned: true }) });
    const pinned = host.querySelector(".assistant-target")!;
    expect(pinned.className).toContain("pinned");
    expect(pinned.textContent).toContain("pinned");
    expect(button("SE", pinned).getAttribute("aria-pressed")).toBe("true");
  });

  it("enables Replace draft only when the store says the result can replace", async () => {
    const { store, update, setReplaceable } = assistStore({
      input: grab.text,
      inputOrigin: "grabbed",
      grab,
      result,
    });
    await mount(store);
    expect(button("Replace draft").disabled).toBe(true);
    setReplaceable(true);
    update({ assist: assistState({ input: grab.text, inputOrigin: "grabbed", grab, result }) });
    expect(button("Replace draft").disabled).toBe(false);
    await click(button("Replace draft"));
    expect(store.replaceDraft).toHaveBeenCalled();
    expect(text()).toContain("Replaced the draft");
  });

  it.each([
    ["changed", "The draft changed after you grabbed it. Grab it again or use Insert."],
    ["other-conversation", "That draft belongs to another conversation."],
    ["ambiguous", "Couldn't find the chat box. Click into it and try again."],
    ["no-composer", "Couldn't find the chat box. Click into it and try again."],
    ["write-failed", "The chat box didn't accept the text. Use Copy."],
  ] as const)("says why a replace failed: %s", async (reason, message) => {
    const { store, setReplaceable } = assistStore({ input: grab.text, inputOrigin: "grabbed", grab, result });
    setReplaceable(true);
    store.replaceDraft.mockResolvedValueOnce({ success: false, reason });
    await mount(store);
    await click(button("Replace draft"));
    expect(host.querySelector('.assistant-error[role="alert"]')?.textContent).toBe(message);
  });

  it("says why a grab failed", async () => {
    const { store } = assistStore();
    store.grab.mockRejectedValueOnce(Object.assign(new Error("Composer ambiguous"), { reason: "ambiguous" }));
    await mount(store);
    await click(button("Grab draft"));
    expect(store.grab).toHaveBeenCalled();
    expect(host.querySelector(".assistant-error")?.textContent).toBe(
      "Couldn't find the chat box. Click into it and try again."
    );
  });

  it("copies, inserts and tries again from the result", async () => {
    const { store } = assistStore({ input: "hej", result: { ...result, request: { ...result.request, grabId: null } } });
    await mount(store);
    expect(host.querySelector(".assistant-result-text")?.textContent).toBe(result.text);
    await click(button("Copy"));
    expect(store.copyResult).toHaveBeenCalled();
    expect(text()).toContain("Copied");
    store.insertResult.mockResolvedValueOnce(false);
    await click(button("Insert at cursor"));
    expect(store.insertResult).toHaveBeenCalled();
    expect(host.querySelector(".assistant-error")?.textContent).toMatch(/Couldn't insert/);
    await click(button("Try again"));
    expect(store.retry).toHaveBeenCalled();
  });

  it("shows a rephrase error inline with Try again", async () => {
    const { store } = assistStore({
      input: "hej",
      status: "error",
      error: { kind: "unreachable", message: "Couldn't reach sj-rag." },
    });
    await mount(store);
    const error = host.querySelector(".assistant-error")!;
    expect(error.textContent).toContain("Couldn't reach sj-rag.");
    await click(button("Try again", error));
    expect(store.retry).toHaveBeenCalled();
  });

  it("marks where the text came from", async () => {
    const { store, update } = assistStore({ input: "Du kan få pengarna tillbaka.", inputOrigin: "rag" });
    await mount(store);
    expect(text()).toContain("From a RAG answer");
    update({ assist: assistState({ input: grab.text, inputOrigin: "grabbed", grab }) });
    expect(text()).toContain("From the chat box");
    await click(button("Clear"));
    expect(store.clearAssist).toHaveBeenCalled();
  });
});

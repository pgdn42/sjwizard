// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ChatTemplateData, FormData } from "../types";

// The modal pulls in Firestore and the button row pulls in the form utils;
// neither is under test here.
vi.mock("./ChatTemplateModal", () => ({ ChatTemplateModal: () => null }));
vi.mock("./DynamicButtonRow", () => ({ DynamicButtonRow: () => null }));
vi.mock("../sync/autocompleteBridge", () => ({
  getAutocompleteEnabled: vi.fn(async () => true),
  setAutocompleteEnabled: vi.fn(async () => {}),
}));

import { ChatModule } from "./ChatModule";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom has neither; MarqueeText needs the one, the auto-scroll the other.
(globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
(Element.prototype as { scrollIntoView?: () => void }).scrollIntoView = () => {};

function tpl(over: Partial<ChatTemplateData>): ChatTemplateData {
  return {
    id: "x",
    labelSE: "",
    contentSE: "",
    labelEN: "",
    contentEN: "",
    visibility: "private",
    ownerId: "u",
    completeWhole: false,
    triggersSE: [],
    triggersEN: [],
    ...over,
  };
}

const bi = (id: string, ownerId = "u") =>
  tpl({
    id,
    ownerId,
    labelSE: `${id} se`,
    contentSE: `${id}-SE`,
    labelEN: `${id} en`,
    contentEN: `${id}-EN`,
  });

let host: HTMLDivElement;
let root: Root;
let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});

function render(templates: ChatTemplateData[], templateOrder?: string[]) {
  act(() => {
    root.render(
      createElement(ChatModule, {
        chatTemplates: templates,
        userId: "u",
        formData: {} as FormData,
        templateOrder,
        onOrderChange: () => {},
      })
    );
  });
}

const search = () => host.querySelector('input[type="text"]') as HTMLInputElement;

function key(k: string) {
  act(() => {
    search().dispatchEvent(
      new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })
    );
  });
}

function type(value: string) {
  const input = search();
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      input,
      value
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function langButtons(rowIndex: number) {
  const row = host.querySelectorAll(".chat-template-row")[rowIndex];
  return [...row.querySelectorAll<HTMLButtonElement>(".chat-template-button")];
}

const rowLabels = () =>
  [...host.querySelectorAll(".chat-template-row")].map((row) =>
    [...row.querySelectorAll(".chat-template-button:not(:disabled) .marquee-text")]
      .map((el) => el.textContent)
      .join("|")
  );

describe("template-sync-5: one-language templates", () => {
  const seOnly = tpl({ id: "se", labelSE: "Hej", contentSE: "Hej, hur kan jag hjälpa dig?" });
  const enOnly = tpl({ id: "en", labelEN: "Hi", contentEN: "Hi, how can I help?" });

  it("renders the English button of an SE-only template disabled, with a hint", () => {
    render([seOnly]);
    const [se, en] = langButtons(0);
    expect(se.disabled).toBe(false);
    expect(en.disabled).toBe(true);
    expect(en.getAttribute("title")).toMatch(/No English version/);
    expect(en.getAttribute("aria-label")).toMatch(/No English version/);
    // The owner holds the pencil, so the owner is pointed at it.
    expect(en.getAttribute("title")).toMatch(/edit the template/);
  });

  it("renders the Swedish button of an EN-only template disabled, and shows the English label", () => {
    render([enOnly]);
    const [se, en] = langButtons(0);
    expect(se.disabled).toBe(true);
    expect(se.getAttribute("title")).toMatch(/No Swedish version/);
    expect(en.disabled).toBe(false);
    expect(en.querySelector(".marquee-text")?.textContent).toBe("Hi");
  });

  it("does not tell a non-owner to edit a template they cannot edit", () => {
    render([{ ...seOnly, ownerId: "someone-else" }]);
    const [, en] = langButtons(0);
    expect(en.getAttribute("title")).toBe("No English version");
  });

  it("Enter on an EN-only row sends the English text without an ArrowRight first", () => {
    render([enOnly]);
    key("Enter");
    expect(writeText).toHaveBeenCalledWith("Hi, how can I help?");
  });

  it("ArrowRight on an SE-only row is refused, so Enter still sends the Swedish text", () => {
    render([seOnly]);
    key("ArrowRight");
    const [se] = langButtons(0);
    expect(se.classList.contains("highlighted-btn")).toBe(true);
    key("Enter");
    expect(writeText).toHaveBeenCalledWith("Hej, hur kan jag hjälpa dig?");
  });

  it("keeps the chosen language across rows, using a one-language row's own language", () => {
    render([bi("a"), seOnly, bi("c")], ["a", "se", "c"]);
    key("ArrowRight"); // English on the bilingual row a
    key("ArrowDown"); // the SE-only row
    key("Enter");
    expect(writeText).toHaveBeenLastCalledWith("Hej, hur kan jag hjälpa dig?");
    key("ArrowDown"); // bilingual row c: the English choice still stands
    key("Enter");
    expect(writeText).toHaveBeenLastCalledWith("c-EN");
  });

  it("finds an EN-only template by its English label, and lands on English", () => {
    render([bi("a"), enOnly]);
    type("hi");
    expect(rowLabels()).toEqual(["Hi"]);
    key("Enter");
    expect(writeText).toHaveBeenCalledWith("Hi, how can I help?");
  });

  it("lists a template saved without any label under its text", () => {
    render([tpl({ id: "nolabel", contentSE: "Ett ögonblick." })]);
    expect(rowLabels()).toEqual(["Ett ögonblick."]);
  });
});

describe("template-sync-3: keyboard selection across a Firestore snapshot", () => {
  const makeTemplates = () => [bi("a"), bi("b"), bi("c", "other")];

  it("keeps the chosen row and language when an unrelated snapshot arrives", () => {
    const order = ["a", "b", "c"]; // stable reference, as for a saved order
    render(makeTemplates(), order);
    key("ArrowDown");
    key("ArrowDown"); // row c
    key("ArrowRight"); // English
    // Someone saves any template: onSnapshot delivers a fresh array of the same docs.
    render(makeTemplates(), order);
    key("Enter");
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith("c-EN");
  });

  it("also holds when the order is a fresh [] on every render (no saved order)", () => {
    render(makeTemplates(), []);
    key("ArrowDown");
    key("ArrowDown");
    key("ArrowRight");
    render(makeTemplates(), []);
    key("Enter");
    expect(writeText).toHaveBeenCalledWith("c-EN");
  });

  it("follows the selected template when a snapshot inserts a row above it", () => {
    render(makeTemplates());
    key("ArrowDown"); // row b
    render([bi("0"), ...makeTemplates()]); // "0 se" sorts first
    key("Enter");
    expect(writeText).toHaveBeenCalledWith("b-SE");
  });

  it("clamps the selection when the list shrinks under it", () => {
    render(makeTemplates());
    key("ArrowDown");
    key("ArrowDown"); // row c
    render([bi("a"), bi("b")]); // c was deleted
    expect(langButtons(1)[0].classList.contains("highlighted-btn")).toBe(true);
    key("Enter");
    expect(writeText).toHaveBeenCalledWith("b-SE");
  });

  it("a new search still resets to the first hit and picks English on an English-only match", () => {
    render(makeTemplates());
    key("ArrowDown");
    key("ArrowDown");
    type("b en");
    key("Enter");
    expect(writeText).toHaveBeenCalledWith("b-EN");
  });
});

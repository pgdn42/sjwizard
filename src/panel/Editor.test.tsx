// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { CustomButton, FormData } from "../types";
import type { FillContext } from "./engine";
import { Editor } from "./Editor";
import type { ButtonRef, EditorProps, EditTarget, PanelTemplate, Platform, TemplateDraft } from "./ports";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// --- the forms and what is edited ------------------------------------------------

const evf = {
  caseNumber: "1-100",
  decision: "50%",
  trainNumber: "421",
  departureDate: "2026-12-19T08:10",
  departureStation: "Stockholm C",
  arrivalStation: "Göteborg C",
  delay: "75",
  producer: "",
};

function context(subCases: FormData["ersattning"]["subCases"] = [], userName = "Elin"): FillContext {
  return {
    userName,
    forms: {
      ersattning: { ...evf, subCases },
      merkostnader: { caseNumber: "", category: "Mat", decision: "Godkänd", compensation: "", subCases: [] },
      ticket: { bookingNumber: "KLM4821X", cardNumber: "", cost: "" },
      templates: { selectedTemplate: "", templateContent: "" },
      notes: { bookingNumber: "", newBookingNumber: "", extraNote: "", notesContent: "" },
    },
  };
}

const saved = (patch: Partial<CustomButton> = {}): CustomButton => ({
  id: "b1",
  label: "Logg",
  icon: "CopyCheckIcon",
  type: "copy",
  displayType: "icon",
  template: "Tåg @Tågnummer",
  ...patch,
});
const buttonIn = (list: string, button: CustomButton): EditTarget => ({
  type: "button",
  module: "ersattning",
  ref: { list, index: 0, button } satisfies ButtonRef,
});
const NEW_BUTTON: EditTarget = { type: "button", module: "ersattning", ref: null };
const NEW_CHAT: EditTarget = { type: "template", kind: "chat", template: null };

const template = (patch: Partial<PanelTemplate> = {}): PanelTemplate => ({
  id: "t1",
  ownerId: "u1",
  visibility: "public",
  labelSE: "Hälsning",
  contentSE: "Hej! Du chattar med @Namn.",
  labelEN: "Greeting",
  contentEN: "Hi! You are chatting with @Namn.",
  triggersSE: ["hej"],
  triggersEN: [],
  completeWhole: true,
  ...patch,
});

const EXTENSION: Platform = { kind: "extension", openLink: () => {} };
const WEB: Platform = { kind: "web", openLink: () => {} };

// --- driving it ------------------------------------------------------------------

let open: { host: HTMLElement; root: Root }[] = [];

async function edit(target: EditTarget, patch: Partial<EditorProps> = {}) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  open.push({ host, root });
  let picked: ((name: string) => void) | null = null;
  const props = {
    target,
    ctx: context(),
    platform: EXTENSION,
    onFieldPicked: (handler: (name: string) => void) => {
      picked = handler;
      return () => {
        picked = null;
      };
    },
    guide: false,
    onGuideDone: vi.fn(),
    onSaveButton: vi.fn<(button: CustomButton) => Promise<void>>(async () => {}),
    onSaveTemplate: vi.fn<(template: TemplateDraft) => Promise<void>>(async () => {}),
    onClose: vi.fn(),
    ...patch,
  };
  await act(async () => root.render(<Editor {...props} />));
  return { host, props, pick: (name: string) => act(async () => picked!(name)) };
}

type Input = HTMLInputElement | HTMLTextAreaElement;
function at<T extends Element = HTMLElement>(host: ParentNode, label: string): T {
  const el = host.querySelector<T>(`[aria-label="${label}"]`);
  if (!el) throw new Error(`nothing labelled ${label}`);
  return el;
}
const textOf = (host: HTMLElement, label = "Text") => at<HTMLTextAreaElement>(host, label);

/** Types over the selection, the way a keyboard does. */
const type = (el: Input, text: string) =>
  act(async () => {
    el.focus();
    el.setRangeText(text, el.selectionStart!, el.selectionEnd!, "end");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
const press = (el: Element, key: string) =>
  act(async () => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    el.dispatchEvent(event);
  });
const buttonSaying = (text: string, host: ParentNode = document) => {
  const found = [...host.querySelectorAll("button")].find((b) => b.textContent === text);
  if (!found) throw new Error(`no button saying ${text}`);
  return found;
};
const click = (el: HTMLElement) => act(async () => el.click());
const check = (host: HTMLElement, label: string) => {
  const found = [...host.querySelectorAll("label")].find((l) => l.textContent === label);
  return found?.querySelector("input") ?? null;
};
const menu = () => document.querySelector<HTMLElement>('[role="listbox"]');
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
const names = () => rows().map((r) => r.querySelector(".e-option-name")!.textContent);
const hintOf = (name: string) =>
  rows().find((r) => r.querySelector(".e-option-name")!.textContent === name)?.querySelector(".e-option-hint")!.textContent;
const chosen = () => names()[rows().findIndex((r) => r.getAttribute("aria-selected") === "true")];
const chips = (host: HTMLElement) => [...at(host, "Lägg in fält").querySelectorAll("button")].map((b) => b.textContent);
/** The forms' titles in the menu, from top to bottom. */
const groups = () => [...document.querySelectorAll(".e-option-group")].map((g) => g.textContent);
/** The small texts above the parts, from top to bottom. */
const labels = (host: ParentNode) => [...host.querySelectorAll(".e-title")].map((l) => l.textContent);
const lines = (host: HTMLElement) => [...host.querySelectorAll(".e-line")].map((l) => l.textContent);

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  for (const { host, root } of open) {
    await act(async () => root.unmount());
    host.remove();
  }
  open = [];
  vi.restoreAllMocks();
});

// --- fields in the text ------------------------------------------------------------

describe("a clicked field", () => {
  it("lands at the caret, with a space only where one is needed, and leaves the caret after it", async () => {
    const { host, pick } = await edit(NEW_BUTTON);
    const text = textOf(host);
    await type(text, "Tåg, min");
    text.setSelectionRange(4, 4);
    await pick("Tågnummer");
    expect(text.value).toBe("Tåg, @Tågnummer min");
    expect(text.selectionStart).toBe("Tåg, @Tågnummer".length);
    expect(document.activeElement).toBe(text);
  });

  it("gets no space in a link, after a space or after other signs", async () => {
    const { host, pick } = await edit(NEW_BUTTON);
    const text = textOf(host);
    await type(text, "Tåg ");
    await pick("Tågnummer");
    expect(text.value).toBe("Tåg @Tågnummer");

    await click(buttonSaying("Öppna länken", host));
    text.setSelectionRange(0, text.value.length);
    await type(text, "https://exempel.se/tag");
    await pick("Tågnummer");
    expect(text.value).toBe("https://exempel.se/tag@Tågnummer");
  });

  it("does not run into the word after it", async () => {
    const { host, pick } = await edit(NEW_BUTTON);
    const text = textOf(host);
    await type(text, "min");
    text.setSelectionRange(0, 0);
    await pick("Försening");
    expect(text.value).toBe("@Försening min");
    expect(text.selectionStart).toBe("@Försening".length);
  });

  it("goes to the text last focused, even from a name field", async () => {
    const { host, pick } = await edit(NEW_CHAT);
    await type(textOf(host, "Text, svenska"), "Hej ");
    await type(textOf(host, "Text, engelska"), "Hi ");
    await type(at<HTMLInputElement>(host, "Mallens namn, svenska"), "Hälsning");
    await pick("Namn");
    expect(textOf(host, "Text, engelska").value).toBe("Hi @Namn");
    expect(textOf(host, "Text, svenska").value).toBe("Hej ");
  });

  it("replaces a half-typed name, and selected text", async () => {
    const { host, pick } = await edit(NEW_BUTTON);
    const text = textOf(host);
    await type(text, "Tåg @tå");
    await pick("Tågnummer");
    expect(text.value).toBe("Tåg @Tågnummer");

    text.setSelectionRange(0, 3);
    await pick("Beslut");
    expect(text.value).toBe("@Beslut @Tågnummer");
  });
});

describe("typing @", () => {
  it("opens a menu that finds any part of a name, best matches first, and Enter takes the chosen", async () => {
    const { host } = await edit(NEW_BUTTON);
    const text = textOf(host);
    expect(menu()).toBeNull();
    await type(text, "Från @AVG");
    expect(names()).toEqual([
      "Avgångsdatum",
      "Avgångstid",
      "Avgångsstation",
      "Avgångsdatum",
      "Avgångstid",
      "Avgångsstation",
    ]);
    expect(groups()).toEqual(["Ersättning vid försening", "Underärende, försening"]);
    expect(rows()[0].querySelector("b")!.textContent).toBe("Avg");
    expect(text.getAttribute("aria-activedescendant")).toBe(rows()[0].id);
    await press(text, "Enter");
    expect(text.value).toBe("Från @Avgångsdatum");
    expect(menu()).toBeNull();
  });

  it("is steered with the arrows, around the ends, and Tab picks too", async () => {
    const { host } = await edit(NEW_BUTTON);
    const text = textOf(host);
    await type(text, "@avg");
    await press(text, "ArrowDown");
    expect(chosen()).toBe("Avgångstid");
    expect(text.getAttribute("aria-activedescendant")).toBe(rows()[1].id);
    await press(text, "ArrowUp");
    await press(text, "ArrowUp");
    expect(chosen()).toBe("Avgångsstation");
    expect(text.getAttribute("aria-activedescendant")).toBe(rows()[5].id);
    // Another name starts from the top.
    await type(text, "ångst");
    expect(chosen()).toBe("Avgångstid");
    await press(text, "ArrowDown");
    await press(text, "Tab");
    expect(text.value).toBe("@Underärende-avgångstid");
  });

  it("picks with a click, and the text keeps the focus", async () => {
    const { host } = await edit(NEW_BUTTON);
    const text = textOf(host);
    await type(text, "Tåg @tåg min");
    expect(menu()).toBeNull();
    text.setSelectionRange(0, text.value.length);
    await type(text, "Tåg @tåg");
    await click(rows()[0]);
    expect(text.value).toBe("Tåg @Tågnummer");
    expect(document.activeElement).toBe(text);
    expect(menu()).toBeNull();
  });

  it("has the forms' own names under the forms' titles, and what each field stands for", async () => {
    const { host } = await edit(NEW_BUTTON);
    await type(textOf(host), "@");
    expect(names().slice(0, 2)).toEqual(["Ärendenummer", "Beslut"]);
    expect(hintOf("Tågnummer")).toBe("421");
    expect(hintOf("Avgångstid")).toBe("08:10");
    expect(hintOf("Namn")).toBe("Elin");
    expect(hintOf("Kortnummer")).toBe("");
    expect(groups()).toEqual([
      "Ersättning vid försening",
      "Underärende, försening",
      "Merkostnader",
      "Underärende, merkostnader",
      "Biljett",
      "Noteringar",
      "Övrigt",
    ]);
  });

  it("tells two cells of the same name apart by their form, the button's own first", async () => {
    const { host } = await edit({ type: "button", module: "notes", ref: null });
    await type(textOf(host), "@bok");
    expect(names()).toEqual(["Bokningsnummer", "Nytt bokningsnummer", "Bokningsnummer"]);
    expect(groups()).toEqual(["Noteringar", "Biljett"]);
    await press(textOf(host), "Enter");
    expect(textOf(host).value).toBe("@Noteringar-bokningsnummer");
  });

  it("opens from its button too, also after Escape", async () => {
    const { host } = await edit(NEW_BUTTON);
    await click(buttonSaying("@ Alla fält", host));
    expect(textOf(host).value).toBe("@");
    expect(menu()).not.toBeNull();
    await press(textOf(host), "Escape");
    expect(menu()).toBeNull();
    await click(buttonSaying("@ Alla fält", host));
    expect(textOf(host).value).toBe("@");
    expect(menu()).not.toBeNull();
  });

  it("starts with the button's own module", async () => {
    const { host } = await edit({ type: "button", module: "merkostnader", ref: null });
    await type(textOf(host), "@");
    expect(groups().slice(0, 3)).toEqual(["Merkostnader", "Underärende, merkostnader", "Ersättning vid försening"]);
    await press(textOf(host), "Enter");
    expect(textOf(host).value).toBe("@MK-ärendenummer");
  });

  it("follows names with a space in them, and leaves other text alone", async () => {
    const { host } = await edit(NEW_BUTTON);
    const text = textOf(host);
    await type(text, "@nytt bok");
    expect(names()).toEqual(["Nytt bokningsnummer"]);
    await type(text, "xyz");
    expect(menu()).toBeNull();
    await type(text, "\n@ ");
    expect(menu()).toBeNull();
    await press(text, "Enter");
    expect(text.value).toBe("@nytt bokxyz\n@ ");
  });

  it("closes only the menu on Escape, and the editor on the next", async () => {
    const { host, props } = await edit(buttonIn("ersattning", saved({ template: "Tåg @avg" })));
    const text = textOf(host);
    expect(menu()).not.toBeNull();
    await press(text, "Escape");
    expect(menu()).toBeNull();
    expect(props.onClose).not.toHaveBeenCalled();
    // Enter is a line break again.
    await press(text, "Enter");
    expect(text.value).toBe("Tåg @avg");
    await press(text, "Escape");
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("goes away with the focus", async () => {
    const { host } = await edit(NEW_BUTTON);
    await type(textOf(host), "@avg");
    await act(async () => at(host, "Knappens namn").focus());
    expect(menu()).toBeNull();
  });

  it("offers nothing about underärenden on the web", async () => {
    const { host } = await edit(NEW_BUTTON, { platform: WEB });
    await type(textOf(host), "@");
    expect(names().filter((n) => /ärende-|huvud/i.test(n!))).toEqual([]);
    expect(names()).toContain("Kortnummer");
  });
});

describe("editing the text", () => {
  it("removes a whole field with one Backspace", async () => {
    const { host } = await edit(buttonIn("ersattning", saved({ template: "Tåg @Nytt bokningsnummer" })));
    const text = textOf(host);
    await press(text, "Backspace");
    expect(text.value).toBe("Tåg ");
    expect(text.selectionStart).toBe(4);
  });

  it("goes through the browser's own typing, so that Ctrl+Z works", async () => {
    const typed = vi.fn((_command: string, _ui?: boolean, text?: string) => {
      const el = document.activeElement as HTMLTextAreaElement;
      el.setRangeText(text!, el.selectionStart, el.selectionEnd, "end");
      el.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    });
    Object.defineProperty(document, "execCommand", { value: typed, configurable: true });
    try {
      const { host, pick } = await edit(buttonIn("ersattning", saved({ template: "Tåg" })));
      await pick("Tågnummer");
      await press(textOf(host), "Backspace");
      expect(typed.mock.calls).toEqual([
        ["insertText", false, " @Tågnummer"],
        ["delete", false, ""],
      ]);
      expect(textOf(host).value).toBe("Tåg ");
    } finally {
      Reflect.deleteProperty(document, "execCommand");
    }
  });

  it("marks the fields that come from an underärende", async () => {
    const { host } = await edit(buttonIn("ersattning", saved({ template: "@Beslut @Underärende-beslut" })));
    expect([...host.querySelectorAll(".e-mark")].map((m) => [m.textContent, m.classList.contains("e-mark-sub")])).toEqual([
      ["@Beslut", false],
      ["@Underärende-beslut", true],
    ]);
  });
});

describe("the parts", () => {
  it("are labelled from top to bottom for a button", async () => {
    const { host } = await edit(NEW_BUTTON);
    expect(labels(host)).toEqual([
      "Knappens namn",
      "När du klickar",
      "Text",
      "Förhandsvisning",
      "Utseende",
      "Visa på",
    ]);
    await click(buttonSaying("Öppna länken", host));
    expect(labels(host)[2]).toBe("Länk");
  });

  it("are the same in both of a template's columns, with triggers in the extension's chat only", async () => {
    const parts = ["Mallens namn", "Text", "Förhandsvisning"];
    const { host } = await edit(NEW_CHAT);
    expect(labels(at(host, "Svenska"))).toEqual([...parts, "Triggers"]);
    expect(labels(at(host, "Engelska"))).toEqual([...parts, "Triggers"]);

    const web = await edit(NEW_CHAT, { platform: WEB });
    expect(labels(at(web.host, "Svenska"))).toEqual(parts);
    expect(check(web.host, "Tab fyller i hela mallen")).toBeNull();
    expect(check(web.host, "Synlig för alla")).toBeNull();
    const other = await edit({ type: "template", kind: "templates", template: null });
    expect(labels(at(other.host, "Svenska"))).toEqual(parts);
  });

  it("say where fields come from, with chips only for what has no cell, and the menu of all", async () => {
    const { host } = await edit(NEW_BUTTON);
    expect(textOf(host).placeholder).toBe("Skriv @ eller klicka ovan för att lägga in ett fält");
    expect(chips(host)).toEqual(["Huvudärende", "Namn", "Dagens datum", "@ Alla fält"]);
    await click(buttonSaying("Namn", at(host, "Lägg in fält")));
    expect(textOf(host).value).toBe("@Namn");

    const mk = await edit({ type: "button", module: "merkostnader", ref: null });
    expect(chips(mk.host)).toEqual(["Huvudärende", "Namn", "Dagens datum", "@ Alla fält"]);
    await click(buttonSaying("Huvudärende", at(mk.host, "Lägg in fält")));
    expect(textOf(mk.host).value).toBe("@MK-huvudärende");
    const web = await edit(NEW_BUTTON, { platform: WEB });
    expect(chips(web.host)).toEqual(["Namn", "Dagens datum", "@ Alla fält"]);
    expect(check(web.host, "Underärenden")).toBeNull();
    const nothing = await edit(NEW_CHAT, { onScreen: new Set() });
    expect(nothing.host.querySelector("textarea")!.placeholder).toBe("Skriv @ för att lägga in ett fält");
    expect(chips(nothing.host)).toEqual(["Namn", "Dagens datum", "@ Alla fält"]);
  });

  it("show the button's looks with their icons", async () => {
    const { host } = await edit(buttonIn("ersattning", saved({ label: "Logg" })));
    const looks = at(host, "Utseende");
    const all = () => [...looks.querySelectorAll("button")];
    expect(all().map((b) => b.textContent)).toEqual(["Ikon", "Bock", "Kryss", "Med namn"]);
    expect(all().every((b) => b.querySelector("svg"))).toBe(true);
    expect(all().map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "true", "false", "false"]);
    // A link has one icon, whatever was chosen.
    await click(buttonSaying("Öppna länken", host));
    expect(all().map((b) => b.textContent)).toEqual(["Ikon", "Med namn"]);
    expect(at(looks, "Ikon").getAttribute("aria-pressed")).toBe("true");
  });
});

describe("a pasted link", () => {
  it("becomes a link with fields, one suggestion at a time", async () => {
    const { host, props } = await edit(NEW_BUTTON);
    const text = textOf(host);
    await click(buttonSaying("Öppna länken", host));
    await type(text, "https://exempel.se/tag/421?datum=2026-12-19");
    await click(buttonSaying("421 → @Tågnummer", host));
    await click(buttonSaying("2026-12-19 → @Avgångsdatum", host));
    expect(text.value).toBe("https://exempel.se/tag/@Tågnummer?datum=@Avgångsdatum");
    expect(host.querySelector('[aria-label="Förslag"]')).toBeNull();
    expect(lines(host)).toEqual(["https://exempel.se/tag/421?datum=2026-12-19"]);

    await type(at<HTMLInputElement>(host, "Knappens namn"), "Tåghistorik");
    await click(buttonSaying("Spara", host));
    expect(props.onSaveButton).toHaveBeenCalledWith({
      id: expect.stringMatching(/^btn-.{36}$/),
      label: "Tåghistorik",
      icon: "CopyIcon",
      type: "link",
      displayType: "text",
      template: "https://exempel.se/tag/@Tågnummer?datum=@Avgångsdatum",
      showMain: true,
      showSub: false,
    });
    expect(props.onClose).toHaveBeenCalledOnce();
  });
});

// --- the result --------------------------------------------------------------------

describe("the result", () => {
  it("is there before there is a text", async () => {
    const { host } = await edit(NEW_BUTTON);
    expect(at(host, "Förhandsvisning").textContent).toBe("Skriv en text för att se hur den blir");
    await type(textOf(host), "Hej");
    expect(at(host, "Förhandsvisning").textContent).toBe("Hej");
  });

  it("shows values and the names of what is missing", async () => {
    const { host } = await edit(buttonIn("ersattning", saved({ template: "Tåg @Tågnummer\nKort @Kortnummer" })));
    expect(lines(host)).toEqual(["Tåg 421", "Kort Kortnummer"]);
    expect(host.querySelector(".e-value")?.textContent).toBe("421");
    expect(host.querySelector(".e-gap")?.textContent).toBe("Kortnummer");
  });

  it("also shows two underärenden when there are none, without touching the forms", async () => {
    const ctx = context();
    const before = JSON.stringify(ctx);
    const log = saved({ template: "Huvudärende @Huvudärende\n@Underärende-ärendenummer @Underärende-beslut\n/@Namn" });
    const { host } = await edit(buttonIn("ersattning", log), { ctx });
    expect(host.textContent).toContain("Med 2 underärenden");
    expect(lines(host)).toEqual([
      "1-100 50%",
      "/Elin",
      "Huvudärende 1-100",
      "1-58214415 100%",
      "1-58214418 50%",
      "/Elin",
    ]);
    expect(JSON.stringify(ctx)).toBe(before);
  });

  it("shows the real underärenden when there are some", async () => {
    const ctx = context([{ ...evf, id: "a", caseNumber: undefined, caseNumbers: ["1-101"] }]);
    const { host } = await edit(buttonIn("ersattning", saved({ template: "@Underärende-ärendenummer" })), { ctx });
    expect(host.textContent).not.toContain("Med 2 underärenden");
    expect(lines(host)).toEqual(["1-101"]);
  });
});

// --- saving a button ---------------------------------------------------------------

describe("saving a button", () => {
  it("keeps the id and what was not changed", async () => {
    const { host, props } = await edit(buttonIn("ersattning", saved()));
    await click(at(at(host, "Utseende"), "Med namn"));
    await click(check(host, "Underärenden")!);
    await click(buttonSaying("Spara", host));
    expect(props.onSaveButton).toHaveBeenCalledWith({
      id: "b1",
      label: "Logg",
      icon: "CopyCheckIcon",
      type: "copy",
      displayType: "text",
      template: "Tåg @Tågnummer",
      showMain: true,
      showSub: true,
    });
  });

  it("from the underärenden's list says so, unless the button already says otherwise", async () => {
    const { host, props } = await edit(buttonIn("ersattning_sub", saved()));
    await click(buttonSaying("Spara", host));
    expect(vi.mocked(props.onSaveButton).mock.calls[0][0]).toMatchObject({ showMain: false, showSub: true });

    const other = await edit(buttonIn("ersattning_sub", saved({ showMain: true, showSub: false })));
    await click(buttonSaying("Spara", other.host));
    expect(vi.mocked(other.props.onSaveButton).mock.calls[0][0]).toMatchObject({ showMain: true, showSub: false });
  });

  it("keeps it in at least one place", async () => {
    const { host } = await edit(buttonIn("ersattning", saved()));
    const [main, sub] = [check(host, "Huvudärende")!, check(host, "Underärenden")!];
    await click(main);
    expect([main.checked, sub.checked]).toEqual([true, false]);
    await click(sub);
    await click(main);
    expect([main.checked, sub.checked]).toEqual([false, true]);
    await click(sub);
    expect([main.checked, sub.checked]).toEqual([false, true]);
  });

  it("names it after its text, and needs a text", async () => {
    const { host, props } = await edit({ type: "button", module: "ticket", ref: null });
    await click(buttonSaying("Spara", host));
    expect(host.querySelector('[role="alert"]')!.textContent).toBe("Skriv en text först.");
    expect(props.onSaveButton).not.toHaveBeenCalled();

    await type(textOf(host), "Bokningsnr: @Bokningsnummer, och mer text");
    expect(host.querySelector('[role="alert"]')!.textContent).toBe("");
    await click(buttonSaying("Spara", host));
    expect(vi.mocked(props.onSaveButton).mock.calls[0][0].label).toBe("Bokningsnr");
    expect(check(host, "Huvudärende")).toBeNull();
  });

  it("stays open when the save fails, with everything in place", async () => {
    let reject: (error: Error) => void = () => {};
    const onSaveButton = vi.fn(() => new Promise<void>((_, no) => (reject = no)));
    const { host, props } = await edit(buttonIn("ersattning", saved()), { onSaveButton });
    const button = buttonSaying("Spara", host);
    await act(async () => {
      button.click();
      button.click();
    });
    expect(onSaveButton).toHaveBeenCalledOnce();
    expect([button.disabled, buttonSaying("Avbryt", host).disabled]).toEqual([true, true]);

    await act(async () => reject(new Error("offline")));
    expect(host.querySelector('[role="alert"]')!.textContent).toBe("Det gick inte att spara. Försök igen.");
    expect(button.disabled).toBe(false);
    expect(textOf(host).value).toBe("Tåg @Tågnummer");
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("offers Ta bort only for something that exists", async () => {
    const fresh = await edit(NEW_BUTTON);
    expect(() => buttonSaying("Ta bort", fresh.host)).toThrow();
    const onDelete = vi.fn(async () => {});
    const { host, props } = await edit(buttonIn("ersattning", saved()), { onDelete });
    await click(buttonSaying("Ta bort", host));
    expect(onDelete).toHaveBeenCalledOnce();
    expect(props.onClose).toHaveBeenCalledOnce();
  });
});

describe("a text from before the fields", () => {
  it("opens converted, which is not a change", async () => {
    const old = saved({ template: "Tåg {ersattning.trainNumber}, {ersattning.decision}" });
    const { host, props } = await edit(buttonIn("ersattning", old));
    expect(textOf(host).value).toBe("Tåg @Tågnummer, @Beslut");
    expect(host.textContent).not.toContain("Äldre format");
    await press(textOf(host), "Escape");
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("opens with the names fields have today, which is not a change either", async () => {
    const { host, props } = await edit(buttonIn("ersattning", saved({ template: "Tåg @Under-tågnummer" })));
    expect(textOf(host).value).toBe("Tåg @Underärende-tågnummer");
    await press(textOf(host), "Escape");
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("is read as the underärende's own on a button that only sits there", async () => {
    const old = saved({ template: "{subcase.trainNumber}" });
    const { host } = await edit(buttonIn("ersattning_sub", old));
    expect(textOf(host).value).toBe("@Underärende-tågnummer");
  });

  it("opens as it was when it cannot be converted", async () => {
    const text = "{{#if_has_subcases}}Flera{{else}}Ett{{/if}} {ersattning.producer}";
    const { host } = await edit(buttonIn("ersattning", saved({ template: text })));
    expect(textOf(host).value).toBe(text);
    expect(host.textContent).toContain("Texten har ett äldre format. Den fungerar, men fält med @ går bara att använda om du skriver om den.");
  });
});

// --- templates -----------------------------------------------------------------------

describe("a template", () => {
  it("keeps its owner and what the editor does not know about", async () => {
    const old = { ...template(), createdAt: "2026-01-01" };
    const { host, props } = await edit({ type: "template", kind: "chat", template: old });
    await type(at<HTMLInputElement>(host, "Triggers, svenska"), ", Hallå,x");
    await click(check(host, "Synlig för alla")!);
    await click(buttonSaying("Spara", host));
    expect(props.onSaveTemplate).toHaveBeenCalledWith({
      ownerId: "u1",
      visibility: "private",
      labelSE: "Hälsning",
      contentSE: "Hej! Du chattar med @Namn.",
      labelEN: "Greeting",
      contentEN: "Hi! You are chatting with @Namn.",
      triggersSE: ["hej", "hallå"],
      triggersEN: [],
      completeWhole: true,
      createdAt: "2026-01-01",
    });
  });

  it("can be in one language, and borrows a missing name", async () => {
    const one = await edit({ type: "template", kind: "templates", template: null });
    await type(textOf(one.host, "Text, engelska"), "Your refund has been made.");
    await click(buttonSaying("Spara", one.host));
    expect(one.props.onSaveTemplate).toHaveBeenCalledWith({
      ownerId: "",
      visibility: "private",
      labelSE: "",
      contentSE: "",
      labelEN: "Your refund has",
      contentEN: "Your refund has been made.",
    });

    const two = await edit({ type: "template", kind: "chat", template: template({ labelEN: "" }) });
    await click(buttonSaying("Spara", two.host));
    expect(vi.mocked(two.props.onSaveTemplate).mock.calls[0][0].labelEN).toBe("Hälsning");
  });

  it("cannot be without a text, or have a name or triggers for a missing one", async () => {
    const { host, props } = await edit(NEW_CHAT);
    const alert = () => host.querySelector('[role="alert"]')!.textContent;
    await click(buttonSaying("Spara", host));
    expect(alert()).toBe("Skriv en text först.");
    await type(textOf(host, "Text, svenska"), "Hej!");
    await type(at<HTMLInputElement>(host, "Triggers, engelska"), "hello");
    await click(buttonSaying("Spara", host));
    expect(alert()).toBe("Skriv den engelska texten också.");
    expect(document.activeElement).toBe(textOf(host, "Text, engelska"));
    expect(props.onSaveTemplate).not.toHaveBeenCalled();
  });
});

// --- leaving ---------------------------------------------------------------------------

describe("leaving", () => {
  it("asks only when something was changed", async () => {
    const { host, props } = await edit(buttonIn("ersattning", saved()));
    const text = textOf(host);
    await type(text, "!");
    await press(text, "Escape");
    expect(props.onClose).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Du har inte sparat.");

    await click(buttonSaying("Fortsätt redigera", host));
    expect(text.value).toBe("Tåg @Tågnummer!");
    expect(document.activeElement).toBe(text);

    await click(buttonSaying("Avbryt", host));
    await click(buttonSaying("Stäng ändå", host));
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("has the browser ask before a changed text is lost with the web page", async () => {
    const leaving = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const { host } = await edit(buttonIn("ersattning", saved()), { platform: WEB });
    expect(leaving()).toBe(false);
    await type(textOf(host), "!");
    expect(leaving()).toBe(true);
    await type(textOf(host), "Tåg @Tågnummer");
    await act(async () => open.pop()!.root.unmount());
    expect(leaving()).toBe(false);
  });
});

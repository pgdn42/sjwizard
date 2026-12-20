// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  createEditor,
  type LexicalEditor,
} from "lexical";
import { registerPlainText } from "@lexical/plain-text";
import {
  readChatText,
  replaceChatText,
  resolveComposer,
  serializeComposer,
} from "./composer";

// The composer messages against a real Lexical editor - the plain-text one the
// harness mounts - so a replace is Lexical reading the range the extension set,
// taking the synthetic paste and reconciling it into the DOM on its own
// schedule. Nothing about the insertion is stubbed.
//
// jsdom lacks five things the path touches, and each is given the smallest
// stand-in that behaves like the browser for it: ClipboardEvent and
// DataTransfer (Lexical recognises the event by its constructor's name),
// isContentEditable, a Range's box (Lexical scrolls a collapsed selection into
// view after it reconciles), and execCommand, which here always reports that
// it did nothing - the plain-contenteditable fallback is not what is under
// test.

class FakeDataTransfer {
  private data = new Map<string, string>();
  get types(): string[] {
    return [...this.data.keys()];
  }
  setData(type: string, value: string): void {
    this.data.set(type, value);
  }
  getData(type: string): string {
    return this.data.get(type) ?? "";
  }
}

// Named ClipboardEvent on purpose: that name is what Lexical checks.
class ClipboardEvent extends Event {
  readonly clipboardData: FakeDataTransfer | null;
  constructor(type: string, init: EventInit & { clipboardData?: FakeDataTransfer } = {}) {
    super(type, init);
    this.clipboardData = init.clipboardData ?? null;
  }
}

beforeEach(() => {
  vi.stubGlobal("ClipboardEvent", ClipboardEvent);
  vi.stubGlobal("DataTransfer", FakeDataTransfer);
  Object.defineProperty(HTMLElement.prototype, "isContentEditable", {
    configurable: true,
    get(this: HTMLElement) {
      const host = this.closest("[contenteditable]");
      return !!host && host.getAttribute("contenteditable") !== "false";
    },
  });
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
  document.execCommand = () => false;
});

const editors: Array<{ editor: LexicalEditor; teardown: () => void }> = [];

afterEach(() => {
  for (const { editor, teardown } of editors.splice(0)) {
    teardown();
    editor.setRootElement(null);
  }
  document.body.innerHTML = "";
  delete (HTMLElement.prototype as { isContentEditable?: boolean }).isContentEditable;
  delete (Range.prototype as Partial<Range>).getBoundingClientRect;
  delete (document as Partial<Document>).execCommand;
  vi.unstubAllGlobals();
});

/** Lexical commits on a microtask; a few macrotasks is plenty for it to land. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
};

/**
 * A plain-text Lexical composer, mounted the way the harness mounts one and
 * seeded with `lines` as paragraphs. Returns its root element.
 */
const mountComposer = async (
  parent: HTMLElement = document.body,
  lines: string[] = [""]
): Promise<HTMLElement> => {
  const el = document.createElement("div");
  // An attribute, not the contentEditable property, which jsdom does not have.
  el.setAttribute("contenteditable", "true");
  el.setAttribute("role", "textbox");
  parent.append(el);
  const editor = createEditor({
    namespace: "composer-test",
    onError: (error) => {
      throw error;
    },
  });
  editor.setRootElement(el);
  const teardown = registerPlainText(editor);
  editors.push({ editor, teardown });
  editor.update(() => {
    const root = $getRoot();
    root.clear();
    for (const line of lines) {
      const paragraph = $createParagraphNode();
      if (line) paragraph.append($createTextNode(line));
      root.append(paragraph);
    }
  });
  await settle();
  return el;
};

/**
 * The workspace's shape around one interaction: the tab panel, the transcript
 * inside it carrying the contact number in its header, and room for the
 * composer next to it.
 */
const mountInteraction = (contactNo: string): HTMLElement => {
  const panel = document.createElement("div");
  panel.setAttribute("role", "tabpanel");
  panel.id = `elevated-tab-panel-${contactNo}`;
  const space = document.createElement("div");
  space.id = "interaction-space";
  const header = document.createElement("span");
  header.textContent = `#${contactNo}`;
  space.append(header);
  panel.append(space);
  document.body.append(panel);
  return panel;
};

describe("reading the composer", () => {
  it("reads the lines and the contact number on screen", async () => {
    const panel = mountInteraction("709359278306");
    await mountComposer(panel, ["Hej Anna!", "", "Tack för ditt tålamod."]);

    expect(readChatText()).toEqual({
      success: true,
      text: "Hej Anna!\n\nTack för ditt tålamod.",
      contactNo: "709359278306",
    });
  });

  it("reads an empty composer as an empty string", async () => {
    await mountComposer();
    expect(readChatText()).toEqual({ success: true, text: "", contactNo: null });
  });
});

describe("replacing the draft", () => {
  it("keeps the newlines of the payload", async () => {
    const el = await mountComposer(document.body, ["gammalt utkast"]);

    const result = await replaceChatText({
      payload: "Hej!\nRad två\r\nRad tre",
      expected: "gammalt utkast",
      contactNo: null,
    });

    expect(result).toEqual({ success: true, text: "Hej!\nRad två\nRad tre" });
    expect(serializeComposer(el)).toBe("Hej!\nRad två\nRad tre");
  });

  it("replaces a multi-paragraph draft whole", async () => {
    const panel = mountInteraction("709359278306");
    const el = await mountComposer(panel, ["Hej Anna,", "", "första stycket", "andra"]);

    const result = await replaceChatText({
      payload: "Hi Anna,\n\nThe rewritten reply.",
      expected: "Hej Anna,\n\nförsta stycket\nandra\n",
      contactNo: "709359278306",
    });

    expect(result).toEqual({ success: true, text: "Hi Anna,\n\nThe rewritten reply." });
    expect(serializeComposer(el)).toBe("Hi Anna,\n\nThe rewritten reply.");
    expect(el.textContent).not.toContain("första");
  });

  it("refuses when the draft changed since it was read", async () => {
    const el = await mountComposer(document.body, ["Hej Anna! Jag kollar"]);

    const result = await replaceChatText({
      payload: "Something else",
      expected: "Hej Anna!",
      contactNo: null,
    });

    expect(result).toEqual({ success: false, reason: "changed" });
    expect(serializeComposer(el)).toBe("Hej Anna! Jag kollar");
  });

  it("refuses in another conversation, before looking at the text", async () => {
    const panel = mountInteraction("111111111111");
    const el = await mountComposer(panel, ["Hej!"]);

    const result = await replaceChatText({
      payload: "Hello!",
      expected: "Hej!",
      contactNo: "709359278306",
    });

    expect(result).toEqual({ success: false, reason: "other-conversation" });
    expect(serializeComposer(el)).toBe("Hej!");
  });

  it("does not guess between two composers with nothing focused", async () => {
    const a = await mountComposer(document.body, ["ett"]);
    const b = await mountComposer(document.body, ["ett"]);

    const result = await replaceChatText({ payload: "två", expected: "ett", contactNo: null });

    expect(result).toEqual({ success: false, reason: "ambiguous" });
    expect(readChatText()).toEqual({ success: false, reason: "ambiguous" });
    expect(serializeComposer(a)).toBe("ett");
    expect(serializeComposer(b)).toBe("ett");
  });

  it("takes the composer the transcript's tab panel holds over a background one", async () => {
    const background = await mountComposer(document.body, ["bakgrund"]);
    const panel = mountInteraction("709359278306");
    const onScreen = await mountComposer(panel, ["på skärmen"]);

    const result = await replaceChatText({
      payload: "ny text",
      expected: "på skärmen",
      contactNo: "709359278306",
    });

    expect(result).toEqual({ success: true, text: "ny text" });
    expect(serializeComposer(onScreen)).toBe("ny text");
    expect(serializeComposer(background)).toBe("bakgrund");
  });

  it("writes to the composer, not to a focused search box beside it", async () => {
    const el = await mountComposer(document.body, ["utkast"]);
    const search = document.createElement("input");
    search.type = "text";
    search.value = "sökord";
    document.body.append(search);
    search.focus();
    expect(document.activeElement).toBe(search);

    expect(resolveComposer()).toEqual({ ok: true, root: el });
    const result = await replaceChatText({ payload: "ny", expected: "utkast", contactNo: null });

    expect(result).toEqual({ success: true, text: "ny" });
    expect(serializeComposer(el)).toBe("ny");
    expect(search.value).toBe("sökord");
  });

  it("reports write-failed when the paste is swallowed without an edit", async () => {
    const el = await mountComposer(document.body, ["utkast"]);
    // Something in front of Lexical takes the paste and does nothing with it -
    // the paste is "handled", and the composer never changes.
    el.addEventListener(
      "paste",
      (event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      { capture: true }
    );

    const result = await replaceChatText({ payload: "ny", expected: "utkast", contactNo: null });

    expect(result).toEqual({ success: false, reason: "write-failed" });
    expect(serializeComposer(el)).toBe("utkast");
  });

  it("reports write-failed when nothing takes the paste at all", async () => {
    const el = await mountComposer(document.body, ["utkast"]);
    el.addEventListener("paste", (event) => event.stopImmediatePropagation(), {
      capture: true,
    });

    const result = await replaceChatText({ payload: "ny", expected: "utkast", contactNo: null });

    expect(result).toEqual({ success: false, reason: "write-failed" });
    expect(serializeComposer(el)).toBe("utkast");
  });

  it("puts the agent's selection back after a failed write", async () => {
    const el = await mountComposer(document.body, ["utkast"]);
    el.addEventListener(
      "paste",
      (event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      { capture: true }
    );
    el.focus();
    const text = el.querySelector("span")!.firstChild!;
    const caret = document.createRange();
    caret.setStart(text, 3);
    caret.collapse(true);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(caret);

    await replaceChatText({ payload: "ny", expected: "utkast", contactNo: null });

    const selection = window.getSelection()!;
    expect(selection.rangeCount).toBe(1);
    expect(selection.getRangeAt(0).startContainer).toBe(text);
    expect(selection.getRangeAt(0).startOffset).toBe(3);
    expect(selection.isCollapsed).toBe(true);
  });
});

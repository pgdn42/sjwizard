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
import { replaceAllText } from "./insert";

// replaceAllText against a real plain-text Lexical editor, plus the two things
// about the order of its events that the editor depends on: the whole root is
// selected, and Lexical has been told so, before the paste arrives.
//
// jsdom stand-ins, as in composer.dom.test.ts: ClipboardEvent and DataTransfer
// (Lexical recognises the event by its constructor's name), isContentEditable,
// a Range's box for Lexical's scroll-into-view, and an execCommand that never
// does anything.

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

const settle = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
};

const mountLexical = async (lines: string[]): Promise<{ el: HTMLElement; editor: LexicalEditor }> => {
  const el = document.createElement("div");
  el.setAttribute("contenteditable", "true");
  document.body.append(el);
  const editor = createEditor({
    namespace: "insert-replace-test",
    onError: (error) => {
      throw error;
    },
  });
  editor.setRootElement(el);
  editors.push({ editor, teardown: registerPlainText(editor) });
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
  return { el, editor };
};

/** What Lexical itself holds, so the check does not lean on the DOM alone. */
const editorText = (editor: LexicalEditor): string =>
  editor.getEditorState().read(() => $getRoot().getTextContent());

describe("replaceAllText", () => {
  it("replaces every paragraph of a Lexical editor with the text", async () => {
    const { el, editor } = await mountLexical(["Hej Anna,", "", "gammalt utkast"]);
    el.focus();

    expect(replaceAllText(el, "Hi Anna,\nnew draft")).toBe(true);
    await settle();

    expect(editorText(editor)).toBe("Hi Anna,\nnew draft");
    expect(el.textContent).not.toContain("gammalt");
  });

  it("replaces even when the composer does not have the focus", async () => {
    const { el, editor } = await mountLexical(["utkast"]);

    expect(replaceAllText(el, "ny")).toBe(true);
    await settle();

    expect(editorText(editor)).toBe("ny");
  });

  it("has the whole root selected, and Lexical told, before the paste arrives", async () => {
    const { el } = await mountLexical(["ett", "två"]);
    const seen: string[] = [];
    const onSelectionChange = () => seen.push("selectionchange");
    document.addEventListener("selectionchange", onSelectionChange);
    el.addEventListener(
      "paste",
      () => {
        const range = window.getSelection()!.getRangeAt(0);
        seen.push(
          range.startContainer === el &&
            range.startOffset === 0 &&
            range.endContainer === el &&
            range.endOffset === el.childNodes.length
            ? "paste over everything"
            : "paste over part"
        );
      },
      { capture: true }
    );

    replaceAllText(el, "tre");
    document.removeEventListener("selectionchange", onSelectionChange);

    expect(seen).toEqual(["selectionchange", "paste over everything"]);
  });

  it("reports true for a paste that was taken without an edit, for the caller to read back", async () => {
    const { el, editor } = await mountLexical(["utkast"]);
    el.addEventListener(
      "paste",
      (event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      { capture: true }
    );

    expect(replaceAllText(el, "ny")).toBe(true);
    await settle();
    expect(editorText(editor)).toBe("utkast");
  });

  it("returns false when nothing handles the paste", () => {
    const el = document.createElement("div");
    el.setAttribute("contenteditable", "true");
    el.textContent = "utkast";
    document.body.append(el);

    expect(replaceAllText(el, "ny")).toBe(false);
    expect(el.textContent).toBe("utkast");
  });

  it("refuses an element that is not a contenteditable", () => {
    const area = document.createElement("textarea");
    area.value = "utkast";
    document.body.append(area);

    expect(replaceAllText(area, "ny")).toBe(false);
    expect(area.value).toBe("utkast");
  });
});

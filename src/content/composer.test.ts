// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readScreenContactNo, resolveComposer, serializeComposer } from "./composer";

// The two halves of the composer module that need a DOM but no editor: the
// canonical serializer, fed the markup Lexical renders, and which element the
// messages are allowed to act on. The editor-backed half - a real paste into a
// real Lexical - is in composer.dom.test.ts.

// jsdom has no isContentEditable; the resolver reads it to skip read-only roots.
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "isContentEditable", {
    configurable: true,
    get(this: HTMLElement) {
      const host = this.closest("[contenteditable]");
      return !!host && host.getAttribute("contenteditable") !== "false";
    },
  });
});

afterEach(() => {
  document.body.innerHTML = "";
  delete (HTMLElement.prototype as { isContentEditable?: boolean }).isContentEditable;
});

/** A root holding `html`, as Lexical would have rendered it. */
const root = (html: string): HTMLElement => {
  const el = document.createElement("div");
  el.innerHTML = html;
  return el;
};

const text = (s: string): string => `<span data-lexical-text="true">${s}</span>`;

describe("serializeComposer", () => {
  it("joins adjacent paragraphs with one newline", () => {
    expect(serializeComposer(root(`<p>${text("Hej Anna!")}</p><p>${text("Tack.")}</p>`))).toBe(
      "Hej Anna!\nTack."
    );
  });

  it("reads inline spans - bold, links - in order, as plain text", () => {
    const html =
      `<p>${text("Läs ")}<strong data-lexical-text="true">villkoren</strong>` +
      `${text(" på ")}<a href="https://www.sj.se"><span data-lexical-text="true">sj.se</span></a>` +
      `${text(".")}</p>`;
    expect(serializeComposer(root(html))).toBe("Läs villkoren på sj.se.");
  });

  it("reads a soft break inside a paragraph as a newline", () => {
    expect(serializeComposer(root(`<p>${text("Rad ett")}<br>${text("Rad två")}</p>`))).toBe(
      "Rad ett\nRad två"
    );
  });

  it("keeps a soft break at the end of a paragraph and drops Lexical's placeholder after it", () => {
    // What Lexical renders for "Hej" + Shift+Enter: the line break, then a
    // placeholder <br> that keeps the new empty line open.
    expect(serializeComposer(root(`<p>${text("Hej")}<br><br></p>`))).toBe("Hej\n");
  });

  it("keeps an empty middle paragraph as an empty line", () => {
    expect(
      serializeComposer(root(`<p>${text("Hej!")}</p><p><br></p><p>${text("Mvh SJ")}</p>`))
    ).toBe("Hej!\n\nMvh SJ");
  });

  it("keeps a trailing empty paragraph, untrimmed", () => {
    expect(serializeComposer(root(`<p>${text("Hej!")}</p><p><br></p>`))).toBe("Hej!\n");
  });

  it("reads a lone placeholder paragraph as the empty string", () => {
    expect(serializeComposer(root("<p><br></p>"))).toBe("");
  });

  it("reads a root with nothing in it as the empty string", () => {
    expect(serializeComposer(root(""))).toBe("");
  });

  it("turns CRLF into LF", () => {
    expect(serializeComposer(root(`<p>${text("ett\r\ntvå")}</p>`))).toBe("ett\ntvå");
  });

  it("leaves leading and trailing spaces alone", () => {
    expect(serializeComposer(root(`<p>${text("  Hej  ")}</p>`))).toBe("  Hej  ");
  });

  it("reads other block elements as lines of their own", () => {
    expect(serializeComposer(root(`<div>${text("ett")}</div><h2>${text("två")}</h2>`))).toBe(
      "ett\ntvå"
    );
  });
});

/** A Lexical root, the way the resolver finds one. */
const lexicalRoot = (parent: HTMLElement, editable = true): HTMLElement => {
  const el = document.createElement("div");
  el.setAttribute("data-lexical-editor", "true");
  el.setAttribute("contenteditable", editable ? "true" : "false");
  el.tabIndex = 0;
  el.innerHTML = "<p><br></p>";
  parent.append(el);
  return el;
};

/** The workspace tab panel with the transcript on screen in it. */
const interaction = (contactNo: string): HTMLElement => {
  const panel = document.createElement("div");
  panel.setAttribute("role", "tabpanel");
  panel.id = `elevated-tab-panel-${contactNo}`;
  panel.innerHTML = `<div id="interaction-space"><span>#${contactNo}</span></div>`;
  document.body.append(panel);
  return panel;
};

describe("resolveComposer", () => {
  it("takes the focused Lexical root, even with another one on the page", () => {
    lexicalRoot(document.body);
    const focused = lexicalRoot(document.body);
    focused.focus();
    expect(resolveComposer()).toEqual({ ok: true, root: focused });
  });

  it("does not let a focused search box pick anything", () => {
    lexicalRoot(document.body);
    lexicalRoot(document.body);
    const search = document.createElement("input");
    document.body.append(search);
    search.focus();
    expect(document.activeElement).toBe(search);
    expect(resolveComposer()).toEqual({ ok: false, reason: "ambiguous" });
  });

  it("prefers the one root in the transcript's tab panel over the rest of the page", () => {
    lexicalRoot(document.body);
    const onScreen = lexicalRoot(interaction("709359278306"));
    expect(resolveComposer()).toEqual({ ok: true, root: onScreen });
  });

  it("is ambiguous with two roots in the tab panel and nothing focused", () => {
    const panel = interaction("709359278306");
    lexicalRoot(panel);
    lexicalRoot(panel);
    expect(resolveComposer()).toEqual({ ok: false, reason: "ambiguous" });
  });

  it("falls back to the one root in the document when the tab panel has none", () => {
    interaction("709359278306");
    const only = lexicalRoot(document.body);
    expect(resolveComposer()).toEqual({ ok: true, root: only });
  });

  it("is ambiguous with two roots in the document and no tab panel", () => {
    lexicalRoot(document.body);
    lexicalRoot(document.body);
    expect(resolveComposer()).toEqual({ ok: false, reason: "ambiguous" });
  });

  it("skips a read-only Lexical root", () => {
    lexicalRoot(document.body, false);
    const editable = lexicalRoot(document.body);
    expect(resolveComposer()).toEqual({ ok: true, root: editable });
  });

  it("never falls back to the largest editable", () => {
    const box = document.createElement("div");
    box.setAttribute("contenteditable", "true");
    box.setAttribute("aria-label", "Type a message");
    document.body.append(box, document.createElement("textarea"));
    expect(resolveComposer()).toEqual({ ok: false, reason: "no-composer" });
  });
});

describe("readScreenContactNo", () => {
  it("reads the contact number of the transcript on screen, not a background header", () => {
    const background = document.createElement("span");
    background.textContent = "#111111111111";
    document.body.append(background);
    interaction("709359278306");
    expect(readScreenContactNo()).toBe("709359278306");
  });

  it("is null with no transcript on screen", () => {
    const header = document.createElement("span");
    header.textContent = "#709359278306";
    document.body.append(header);
    expect(readScreenContactNo()).toBeNull();
  });
});

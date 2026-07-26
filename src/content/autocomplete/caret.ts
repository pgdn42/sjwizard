// Where the caret is on screen, and what the user typed just before it.
//
// The ghost lives outside the editor, so it has to be placed at viewport
// coordinates the editor never hands out. Two substrates need two techniques:
// a collapsed Range's client rect for contenteditables, and the classic
// mirror-div trick for textareas.
//
// The line context answers two questions the controller needs on every
// keystroke: is there text after the caret on this line (then a suggestion
// would overlap it, so there must not be one), and what are the match windows -
// the text back to the nearest line break, sentence end, or field start, and
// the shorter cut of it that also breaks on commas, emoticons and emoji.

/** Tag names that end a visual line. Cheaper - and layout-safe - than asking
 *  getComputedStyle for the display of every node on every keystroke. */
const BLOCK_TAGS = new Set([
  "ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "DD", "DIV", "DL", "DT",
  "FIELDSET", "FIGCAPTION", "FIGURE", "FOOTER", "FORM", "H1", "H2", "H3",
  "H4", "H5", "H6", "HEADER", "HR", "LI", "MAIN", "NAV", "OL", "P", "PRE",
  "SECTION", "TABLE", "TD", "TH", "TR", "UL",
]);

/**
 * The two match windows, both read backwards from the caret.
 *
 * `strict` is the sentence the agent is writing, and the only thing matched
 * against today. `soft` cuts the same text shorter, at the punctuation that
 * ends a thought without ending a sentence: it is what a trigger keyword will
 * be looked up in, so one can still fire after a comma or an emoji while
 * completions keep matching whole sentences.
 *
 * `soft` is always a suffix of `strict`, and equal to it when the sentence
 * holds no softer boundary.
 */
export interface CaretWindows {
  strict: string;
  soft: string;
}

export interface CaretContext {
  /** Viewport x of the caret. */
  x: number;
  /** Viewport y of the top of the caret's line box. */
  y: number;
  /** Height of the caret's line box. */
  height: number;
  /** Typed text from the caret back to the nearest boundary of each kind. */
  windows: CaretWindows;
  /** True when non-whitespace text follows the caret on its visual line. */
  textAfter: boolean;
  /** Viewport x of the composer's content-box right edge. */
  maxRightX: number;
}

/**
 * Caret position and line context for `el`, or null when there is no usable
 * collapsed caret inside it (no selection, a range selection, a detached
 * element, an editor that hands back no rects).
 */
export function readCaretContext(el: HTMLElement): CaretContext | null {
  const context =
    el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement
      ? readInputCaret(el)
      : readEditableCaret(el);
  if (!context) return null;
  return { ...context, maxRightX: contentRightEdge(el) };
}

/**
 * The strict match window: everything from the caret back to the nearest
 * newline, end of sentence, or start of field. Leading whitespace is left in -
 * the matcher trims it and counts characters itself.
 */
export function matchWindow(before: string): string {
  return strictWindow(lineAt(before));
}

/** Both windows for the same caret, read off the same line in one pass each. */
export function matchWindows(before: string): CaretWindows {
  const line = lineAt(before);
  return { strict: strictWindow(line), soft: softWindow(line) };
}

/** Emoticons that end a thought the way a comma does. Exported so the rest of
 *  the extension talks about the same list. */
export const EMOTICONS: readonly string[] = [":)", ":(", ":D", ";)", ":P", "<3"];

/** The text of the caret's own line - everything after the last newline. */
const lineAt = (before: string): string =>
  before.slice(before.lastIndexOf("\n") + 1);

function strictWindow(line: string): string {
  let start = 0;
  for (let i = 0; i < line.length - 1; i++) {
    // A terminator only ends a sentence when whitespace follows it, so "12.30"
    // and "bla.se" stay inside one window.
    if (isTerminator(line[i]) && isSpace(line[i + 1])) start = i + 1;
  }
  return line.slice(start);
}

/**
 * An emoji as it actually arrives from a picker or a phone keyboard: a
 * pictograph (or a regional indicator, for flags) plus whatever components
 * trail it. Matching the pictograph alone would miss most real input, because
 * the codepoint right before the space is usually a component - the U+FE0F in
 * "❤️", the skin tone in "👍🏽", the second half of "🇸🇪".
 *
 * The trailing run is spelled out rather than written as `\p{Emoji_Component}`,
 * which also covers the ASCII digits, "#" and "*" - and would turn every "12 "
 * into a boundary.
 */
const EMOJI =
  "(?:\\p{Extended_Pictographic}|\\p{Regional_Indicator})[\\p{Emoji_Modifier}\\uFE0F]*";

/**
 * Everything the strict window breaks on, plus commas, the emoticons above and
 * emoji. Each still only counts with whitespace after it - the same guard that
 * keeps "12.30" whole keeps "12,30" whole. Longest emoticon first, so a future
 * one that starts with a shorter one cannot be swallowed by it.
 */
const SOFT_BOUNDARY = new RegExp(
  `(?:[.!?,]|${[...EMOTICONS]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join("|")}|${EMOJI})(?=\\s)`,
  "gu"
);

function softWindow(line: string): string {
  let start = 0;
  // The last boundary wins, and it is never earlier than the strict one - every
  // strict boundary is a soft boundary too - so `soft` is a suffix of `strict`.
  for (const boundary of line.matchAll(SOFT_BOUNDARY)) {
    start = boundary.index + boundary[0].length;
  }
  return line.slice(start);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const isSpace = (char: string): boolean => /\s/.test(char);
const isTerminator = (char: string): boolean =>
  char === "." || char === "!" || char === "?";

/** Right edge of the content box, clamped to the viewport. */
function contentRightEdge(el: HTMLElement): number {
  const rect = el.getBoundingClientRect();
  const style = window.getComputedStyle(el);
  const borderRight = parseFloat(style.borderRightWidth) || 0;
  const borderLeft = parseFloat(style.borderLeftWidth) || 0;
  const paddingRight = parseFloat(style.paddingRight) || 0;
  // offsetWidth - clientWidth is the borders plus a vertical scrollbar, if any.
  const scrollbar = Math.max(
    0,
    el.offsetWidth - el.clientWidth - borderLeft - borderRight
  );
  return Math.min(
    rect.right - borderRight - scrollbar - paddingRight,
    window.innerWidth
  );
}

// --- contenteditable -------------------------------------------------------

type LocalContext = Omit<CaretContext, "maxRightX">;

function readEditableCaret(el: HTMLElement): LocalContext | null {
  if (!el.isContentEditable) return null;
  const selection = window.getSelection();
  if (!selection || !selection.isCollapsed || selection.rangeCount === 0) {
    return null;
  }
  const range = selection.getRangeAt(0);
  const node = range.startContainer;
  if (!el.contains(node)) return null;

  const rect = caretRect(range);
  if (!rect) return null;

  const { before, after } = splitLine(
    blockAncestor(node, el),
    node,
    range.startOffset
  );
  return {
    x: rect.left,
    y: rect.top,
    height: rect.height,
    windows: matchWindows(before),
    textAfter: /\S/.test(after.split("\n", 1)[0] ?? ""),
  };
}

/**
 * A collapsed range reports a zero-width rect in Chrome. Older engines report
 * nothing at all at the start of a line, so fall back to the bounding box and
 * then to the containing element's first line box.
 */
function caretRect(range: Range): DOMRect | null {
  const rects = range.getClientRects();
  if (rects.length > 0 && rects[0].height > 0) return rects[0];

  const bounds = range.getBoundingClientRect();
  if (bounds.height > 0) return bounds;

  const node = range.startContainer;
  const element =
    node.nodeType === Node.ELEMENT_NODE
      ? (node as HTMLElement)
      : node.parentElement;
  const fallback = element?.getClientRects()[0];
  return fallback && fallback.height > 0 ? fallback : null;
}

/** Nearest ancestor that ends a line - a paragraph, list item, or the root. */
function blockAncestor(node: Node, root: HTMLElement): HTMLElement {
  let element =
    node.nodeType === Node.ELEMENT_NODE
      ? (node as HTMLElement)
      : node.parentElement;
  while (element && element !== root) {
    if (BLOCK_TAGS.has(element.tagName)) return element;
    element = element.parentElement;
  }
  return root;
}

/**
 * The block's text split at the caret, with `<br>` and nested block starts
 * written out as newlines - so "the rest of this visual line" is just the text
 * up to the first newline of the `after` half.
 */
function splitLine(
  block: HTMLElement,
  caretNode: Node,
  caretOffset: number
): { before: string; after: string } {
  const point = document.createRange();
  point.setStart(caretNode, caretOffset);
  point.collapse(true);

  const before: string[] = [];
  const after: string[] = [];
  const walker = document.createTreeWalker(
    block,
    NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT
  );

  let node = walker.nextNode();
  while (node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.nodeValue ?? "";
      if (node === caretNode) {
        before.push(text.slice(0, caretOffset));
        after.push(text.slice(caretOffset));
      } else {
        (startsBeforeCaret(point, node) ? before : after).push(text);
      }
    } else {
      const tag = (node as Element).tagName;
      if (tag === "BR" || BLOCK_TAGS.has(tag)) {
        (startsBeforeCaret(point, node) ? before : after).push("\n");
      }
    }
    node = walker.nextNode();
  }

  return { before: before.join(""), after: after.join("") };
}

/** A text node on the caret's own line, and how many of its characters lie
 *  before the caret - its full length, except in the node holding the caret. */
export interface TextRun {
  node: Text;
  length: number;
}

/**
 * The text nodes between the start of the caret's visual line and the caret
 * itself, in document order. A `<br>` or a nested block start before the caret
 * clears what was collected, so the runs never reach back across a newline -
 * which is what lets a caller walk characters backwards without leaving the
 * line the caret is on.
 */
export function lineRunsBeforeCaret(
  root: HTMLElement,
  caretNode: Node,
  caretOffset: number
): TextRun[] {
  const point = document.createRange();
  point.setStart(caretNode, caretOffset);
  point.collapse(true);

  let runs: TextRun[] = [];
  const walker = document.createTreeWalker(
    blockAncestor(caretNode, root),
    NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT
  );

  let node = walker.nextNode();
  while (node) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node === caretNode) {
        runs.push({ node: node as Text, length: caretOffset });
        break;
      }
      // Document order: the first node that is not before the caret means
      // every node left is behind it too.
      if (!startsBeforeCaret(point, node)) break;
      runs.push({ node: node as Text, length: (node.nodeValue ?? "").length });
    } else {
      const tag = (node as Element).tagName;
      if (tag === "BR" || BLOCK_TAGS.has(tag)) {
        if (!startsBeforeCaret(point, node)) break;
        runs = [];
      }
    }
    node = walker.nextNode();
  }
  return runs;
}

/** True when `node` starts strictly before the caret point. */
function startsBeforeCaret(point: Range, node: Node): boolean {
  try {
    return point.comparePoint(node, 0) < 0;
  } catch {
    // comparePoint throws for nodes outside the point's tree; those are not
    // before the caret in any useful sense.
    return false;
  }
}

// --- textarea / input ------------------------------------------------------

function readInputCaret(
  el: HTMLTextAreaElement | HTMLInputElement
): LocalContext | null {
  const position = el.selectionStart;
  if (position === null || position !== el.selectionEnd) return null;

  const value = el.value;
  const coordinates = getCaretCoordinates(el, position);
  return {
    x: coordinates.left,
    y: coordinates.top,
    height: coordinates.height,
    windows: matchWindows(value.slice(0, position)),
    textAfter: /\S/.test(value.slice(position).split("\n", 1)[0] ?? ""),
  };
}

// Copied from src/utils.ts (the panel's own caret helper) on purpose: nothing
// under src/content/ may import panel code, or the content-script bundle stops
// being self-contained. The one change from the original is the line-height
// fallback - "normal" parses to NaN, which would place the ghost nowhere.
function getCaretCoordinates(
  element: HTMLTextAreaElement | HTMLInputElement,
  position: number
) {
  const properties = [
    "direction", "boxSizing", "width", "height", "overflowX", "overflowY",
    "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth",
    "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
    "fontStyle", "fontVariant", "fontWeight", "fontStretch", "fontSize",
    "fontSizeAdjust", "lineHeight", "fontFamily", "textAlign", "textTransform",
    "textIndent", "textDecoration", "letterSpacing", "wordSpacing", "tabSize", "MozTabSize",
  ];

  const isFirefox = "mozInnerScreenX" in window;

  const div = document.createElement("div");
  div.id = "input-textarea-caret-position-mirror-div";
  document.body.appendChild(div);

  const style = div.style as unknown as Record<string, string>;
  const computed = window.getComputedStyle(element) as unknown as Record<
    string,
    string
  >;

  // The original only ever mirrored textareas. An <input> never wraps, so it
  // gets "pre" instead - otherwise a long value wraps in the mirror and the
  // caret is measured on the wrong line.
  style.whiteSpace = element instanceof HTMLInputElement ? "pre" : "pre-wrap";
  style.wordWrap = "break-word";
  style.position = "absolute";
  style.visibility = "hidden";

  properties.forEach(function (prop) {
    style[prop] = computed[prop];
  });

  if (isFirefox) {
    if (element.scrollHeight > parseInt(computed.height))
      style.overflowY = "scroll";
  } else {
    style.overflow = "hidden";
  }

  div.textContent = element.value.substring(0, position);

  const span = document.createElement("span");
  span.textContent = element.value.substring(position) || ".";
  div.appendChild(span);

  const lineHeight = parseInt(computed.lineHeight);
  const coordinates = {
    top: span.offsetTop + parseInt(computed.borderTopWidth),
    left: span.offsetLeft + parseInt(computed.borderLeftWidth),
    height: Number.isNaN(lineHeight)
      ? Math.round((parseInt(computed.fontSize) || 16) * 1.2)
      : lineHeight,
  };

  document.body.removeChild(div);

  const rect = element.getBoundingClientRect();
  return {
    top: rect.top + coordinates.top - element.scrollTop,
    left: rect.left + coordinates.left - element.scrollLeft,
    height: coordinates.height,
  };
}

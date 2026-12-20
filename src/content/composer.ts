// The CXone reply box as the Assistant module sees it: which element it is,
// what it holds, and replacing what it holds with a rewritten draft.
//
// This is deliberately stricter than the composer discovery the template insert
// and the ghost use. Those write at the caret the agent is already sitting in,
// where the worst a wrong guess does is miss. A replace takes out everything in
// the box, so it only ever acts on an element it can name for certain - a
// Lexical root - and answers "ambiguous" or "no-composer" rather than falling
// back to the largest editable on the page.
//
// Part of the content script, so it is imported by src/content only and takes
// the contract's types with `import type`: a value import from src/assist would
// drag a shared chunk into the classic cxone.js bundle.

import type {
  ReadChatTextResponse,
  ReplaceChatTextRequest,
  ReplaceChatTextResponse,
} from "../assist/types";
import { replaceAllText } from "./autocomplete/insert";
import { INTERACTION_SPACE, readContactNo } from "./capture/parser";

/** Set by Lexical itself on every editor root, whatever the host app builds. */
const LEXICAL_ROOT = '[data-lexical-editor="true"]';

/** The workspace tab panel an interaction renders into; see the parser. */
const TAB_PANEL = '[role="tabpanel"][id^="elevated-tab-panel-"]';

/** How long a replace waits for Lexical to reconcile the paste into the DOM. */
const RECONCILE_TIMEOUT_MS = 500;

/** How often it looks in the meantime. */
const RECONCILE_POLL_MS = 16;

export type ComposerResolution =
  | { ok: true; root: HTMLElement }
  | { ok: false; reason: "no-composer" | "ambiguous" };

/**
 * A Lexical root the agent could type into. Lexical marks read-only roots too,
 * and one of those can never be the reply box, so it would only ever turn a
 * certain answer into an ambiguous one.
 */
const isEditableRoot = (el: Element): el is HTMLElement =>
  el instanceof HTMLElement && el.isContentEditable;

const editableRootsIn = (scope: ParentNode): HTMLElement[] =>
  Array.from(scope.querySelectorAll(LEXICAL_ROOT)).filter(isEditableRoot);

/**
 * The composer, in order of certainty:
 *
 * 1. the Lexical root the focus is in - the agent's own pick, and the only
 *    thing that settles a page with several;
 * 2. the single Lexical root in the workspace tab panel holding the transcript
 *    on screen, so a background interaction's box is never the one written to;
 * 3. the single Lexical root in the document.
 *
 * A focused element that is not inside a Lexical root - the search box beside
 * the composer - says nothing either way, and resolution carries on without
 * it. Two roots at a step is `ambiguous`, never a guess; none anywhere is
 * `no-composer`.
 */
export const resolveComposer = (doc: Document = document): ComposerResolution => {
  const active = doc.activeElement;
  const focused = active?.closest(LEXICAL_ROOT) ?? null;
  if (focused && isEditableRoot(focused)) return { ok: true, root: focused };

  const tabPanel = doc.querySelector(INTERACTION_SPACE)?.closest(TAB_PANEL) ?? null;
  if (tabPanel) {
    const inPanel = editableRootsIn(tabPanel);
    if (inPanel.length === 1) return { ok: true, root: inPanel[0] };
    if (inPanel.length > 1) return { ok: false, reason: "ambiguous" };
  }

  const inDocument = editableRootsIn(doc);
  if (inDocument.length === 1) return { ok: true, root: inDocument[0] };
  if (inDocument.length > 1) return { ok: false, reason: "ambiguous" };
  return { ok: false, reason: "no-composer" };
};

/** Line breaks as the composer and the paste both end up with them. */
const normalizeNewlines = (text: string): string => text.replace(/\r\n?/g, "\n");

/** A `<br>` inside a block, kept apart from the text so it can be dropped. */
const BREAK = Symbol("br");

/** The text and line breaks inside one block, in document order. */
const blockPieces = (block: Node, into: Array<string | typeof BREAK>): void => {
  for (const child of Array.from(block.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      into.push(child.nodeValue ?? "");
    } else if (child instanceof HTMLBRElement) {
      into.push(BREAK);
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      blockPieces(child, into);
    }
  }
};

/** Elements that make a top-level line of their own; anything else is inline. */
const isBlock = (node: Node): boolean =>
  node instanceof HTMLElement &&
  /^(P|DIV|H[1-6]|LI|UL|OL|BLOCKQUOTE|PRE)$/.test(node.tagName);

/**
 * The composer's text in the one form every comparison uses: what the agent
 * grabs, what a replace checks against `expected`, and what it reads back
 * after writing. Read off the DOM rather than out of Lexical, because the
 * content script has no handle on CXone's editor instance.
 *
 * Each top-level block is one line, and the lines are joined with "\n". Inside
 * a block the text is taken in order and a `<br>` is a "\n" - except one
 * trailing `<br>`, which is how Lexical keeps an empty paragraph (or the line
 * after a final soft break) open, and is not text the agent typed. Nothing is
 * trimmed here; comparisons trimEnd both sides and do nothing else.
 */
export const serializeComposer = (root: HTMLElement): string => {
  const lines: string[] = [];
  let inline: Array<string | typeof BREAK> | null = null;

  const flush = (pieces: Array<string | typeof BREAK>): void => {
    if (pieces[pieces.length - 1] === BREAK) pieces.pop();
    lines.push(pieces.map((piece) => (piece === BREAK ? "\n" : piece)).join(""));
  };

  for (const child of Array.from(root.childNodes)) {
    if (isBlock(child)) {
      if (inline) flush(inline);
      inline = null;
      const pieces: Array<string | typeof BREAK> = [];
      blockPieces(child, pieces);
      flush(pieces);
    } else {
      // Lexical never leaves text straight under the root, but a stray inline
      // run still reads as the one line it looks like rather than vanishing.
      inline ??= [];
      if (child instanceof HTMLBRElement) inline.push(BREAK);
      else if (child.nodeType === Node.TEXT_NODE) inline.push(child.nodeValue ?? "");
      else if (child.nodeType === Node.ELEMENT_NODE) blockPieces(child, inline);
    }
  }
  if (inline) flush(inline);

  return normalizeNewlines(lines.join("\n"));
};

/** The one comparison the canonical text is ever put through. */
const sameText = (a: string, b: string): boolean => a.trimEnd() === b.trimEnd();

/**
 * The contact number of the interaction on screen, read exactly the way the
 * capture files its rows: scoped to the transcript panel, so a background
 * interaction's header is never the one that answers.
 */
export const readScreenContactNo = (doc: Document = document): string | null => {
  const panel = doc.querySelector(INTERACTION_SPACE);
  return panel ? readContactNo(panel) : null;
};

export const readChatText = (doc: Document = document): ReadChatTextResponse => {
  const composer = resolveComposer(doc);
  if (!composer.ok) return { success: false, reason: composer.reason };
  return {
    success: true,
    text: serializeComposer(composer.root),
    contactNo: readScreenContactNo(doc),
  };
};

/** The ranges the page had selected, so a failed replace can hand them back. */
const saveSelection = (): Range[] => {
  const selection = window.getSelection();
  if (!selection) return [];
  const ranges: Range[] = [];
  for (let i = 0; i < selection.rangeCount; i++) {
    ranges.push(selection.getRangeAt(i).cloneRange());
  }
  return ranges;
};

/**
 * Puts a saved selection back, if the nodes it pointed into are still on the
 * page. Tidying up after a write that already failed, so it may fail too.
 */
const restoreSelection = (ranges: Range[]): void => {
  try {
    const selection = window.getSelection();
    if (!selection) return;
    const live = ranges.filter(
      (range) => range.startContainer.isConnected && range.endContainer.isConnected
    );
    if (live.length === 0) return;
    selection.removeAllRanges();
    for (const range of live) selection.addRange(range);
    // Lexical is told the same way the replace told it about the select-all.
    document.dispatchEvent(new Event("selectionchange"));
  } catch {
    // A selection the browser will not take back is not worth an exception.
  }
};

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Polls the composer until it reads as `target`. Timeouts rather than
 * animation frames: the CXone tab may be in the background while the agent
 * works in the side panel's window, and a background tab gets no frames.
 */
const waitForText = async (root: HTMLElement, target: string): Promise<boolean> => {
  const deadline = Date.now() + RECONCILE_TIMEOUT_MS;
  for (;;) {
    if (sameText(serializeComposer(root), target)) return true;
    if (Date.now() >= deadline) return false;
    await wait(RECONCILE_POLL_MS);
  }
};

/**
 * Replaces the draft with `payload`, refusing unless the box still belongs to
 * the conversation the draft was read from and still holds exactly what was
 * read. The checks run in that order, and only then does anything touch the
 * composer.
 *
 * The write is one synthetic paste over a select-all. Lexical reconciles a
 * paste in its own update, so success is not the paste being accepted but the
 * composer reading back as the payload within RECONCILE_TIMEOUT_MS. Anything
 * short of that is `write-failed`, with the agent's selection put back where
 * possible, so the panel can tell them to copy instead.
 */
export const replaceChatText = async (
  request: Pick<ReplaceChatTextRequest, "payload" | "expected" | "contactNo">,
  doc: Document = document
): Promise<ReplaceChatTextResponse> => {
  const composer = resolveComposer(doc);
  if (!composer.ok) return { success: false, reason: composer.reason };
  const { root } = composer;

  const onScreen = readScreenContactNo(doc);
  if (onScreen !== null && request.contactNo !== null && onScreen !== request.contactNo) {
    return { success: false, reason: "other-conversation" };
  }

  if (!sameText(serializeComposer(root), request.expected)) {
    return { success: false, reason: "changed" };
  }

  const previous = saveSelection();
  // Only when it is not already focused, as in the harness probe: refocusing
  // a composer can move the caret, and the agent's own selection is what a
  // failed replace puts back.
  if (doc.activeElement !== root) root.focus();

  const target = normalizeNewlines(request.payload);
  const pasted = replaceAllText(root, target);
  if (pasted && (await waitForText(root, target))) {
    return { success: true, text: serializeComposer(root) };
  }
  restoreSelection(previous);
  return { success: false, reason: "write-failed" };
};

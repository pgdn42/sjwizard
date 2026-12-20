// Writing text into an editor the extension does not own.
//
// The insertion itself is lifted verbatim from the original cxone.ts path: it
// was tuned against the real CXone reply box, so with `replaceCharsBefore` left
// at 0 it still does exactly what it always did. Two things were added around
// it - the seam (the caller passes the element and decides about focus, because
// the autocomplete inserts into the element the user is already typing in and
// must not steal focus), and the ability to swallow the characters in front of
// the caret, which is how a typed trigger code turns into the text it stands
// for.

import { lineRunsBeforeCaret } from "./caret";

// React ignores direct .value assignment; go through the native setter and
// fire an input event so the controlled component picks the change up.
const setNativeValue = (
  el: HTMLTextAreaElement | HTMLInputElement,
  value: string
) => {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) {
    setter.call(el, value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
};

/**
 * The value and caret an input ends up with: `text` takes the place of the
 * selection plus the `replaceCharsBefore` characters in front of it, clamped
 * to the start of the field. Split out from the DOM work so the arithmetic can
 * be tested without a browser.
 */
export const spliceValue = (
  value: string,
  selectionStart: number,
  selectionEnd: number,
  text: string,
  replaceCharsBefore: number
): { value: string; caret: number } => {
  const start = Math.max(0, selectionStart - replaceCharsBefore);
  return {
    value: value.slice(0, start) + text + value.slice(selectionEnd),
    caret: start + text.length,
  };
};

/**
 * Where a span of `count` characters ending at the end of `runs` begins: which
 * run holds its start, and the offset into that run. Null when the runs do not
 * hold that many characters between them - the refusal below, decided here
 * where it can be tested without a DOM.
 *
 * Runs are walked newest first, and the walk stops on the run that can cover
 * what is left rather than on the one that empties the count exactly, so a
 * zero-length run in the middle is stepped over instead of anchoring a span at
 * a position that holds nothing.
 */
export const spanStart = (
  runs: readonly { length: number }[],
  count: number
): { index: number; offset: number } | null => {
  let remaining = count;
  let index = runs.length - 1;
  while (index >= 0 && runs[index].length < remaining) {
    remaining -= runs[index].length;
    index -= 1;
  }
  if (index < 0) return null;
  return { index, offset: runs[index].length - remaining };
};

/**
 * Selects the `count` characters in front of the collapsed caret inside `el`,
 * so that whatever is written next replaces them. False when there is no
 * usable caret in `el`, or when its line does not hold that many characters -
 * refusing rather than shortening the span on purpose, because a partial
 * replace would leave half a trigger code behind in a live customer message,
 * and writing nothing at all is the safer failure.
 */
const selectBeforeCaret = (el: HTMLElement, count: number): boolean => {
  const selection = window.getSelection();
  if (!selection || !selection.isCollapsed || selection.rangeCount === 0) {
    return false;
  }
  const caret = selection.getRangeAt(0);
  if (!el.contains(caret.startContainer)) return false;

  // Take the characters off the end of the line's text nodes, newest first,
  // until `count` of them are covered.
  const runs = lineRunsBeforeCaret(el, caret.startContainer, caret.startOffset);
  const span = spanStart(runs, count);
  if (!span) return false;

  const range = document.createRange();
  range.setStart(runs[span.index].node, span.offset);
  range.setEnd(caret.startContainer, caret.startOffset);
  selection.removeAllRanges();
  selection.addRange(range);

  // Lexical keeps its own selection and only re-reads the DOM's on certain
  // events - selectionchange and beforeinput among them, a paste not. The
  // browser does fire selectionchange for the range just set, but not until
  // this task ends, which is long after the paste below has been handled
  // against the old, still collapsed selection - the trigger survives and the
  // text lands next to it. Firing the event by hand hands Lexical the range now
  // instead of in a moment; every other editor either ignores it or learns the
  // same true thing one tick early.
  document.dispatchEvent(new Event("selectionchange"));
  return true;
};

/**
 * Puts the caret back at the end of whatever is selected. Only the failed
 * replace below needs it, and it is allowed to fail silently: it is tidying up
 * after an insertion that already went wrong.
 */
const collapseSelection = (): void => {
  try {
    window.getSelection()?.collapseToEnd();
  } catch {
    // A selection the browser will not collapse is not worth an exception here.
  }
};

/**
 * Inserts `text` at `el`'s caret, replacing the selection if there is one, and
 * the `replaceCharsBefore` characters in front of it as well. Does NOT focus
 * the element - the caller decides. Returns false when the element is not an
 * editable this module knows how to write to, or when the characters to
 * replace could not be reached.
 */
export const insertTextAtCaret = (
  el: HTMLElement,
  text: string,
  replaceCharsBefore = 0
): boolean => {
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    const spliced = spliceValue(el.value, start, end, text, replaceCharsBefore);
    setNativeValue(el, spliced.value);
    el.setSelectionRange(spliced.caret, spliced.caret);
    return true;
  }

  if (el.isContentEditable) {
    // Selecting the characters to replace is the whole trick: both paths below
    // overwrite a selection, so the trigger the agent typed leaves in the same
    // edit that brings the text in - one undo step, and no moment where the
    // composer holds both.
    let selected = false;
    if (replaceCharsBefore > 0) {
      if (!selectBeforeCaret(el, replaceCharsBefore)) return false;
      selected = true;
    }
    const normalized = text.replace(/\r\n?/g, "\n");
    // The CXone reply box is a Lexical editor. Lexical mangles multi-line
    // execCommand inserts (newlines stripped, first line sometimes dropped by
    // its reconciler), but it fully supports paste events - so hand it the
    // text as a synthetic paste.
    const data = new DataTransfer();
    data.setData("text/plain", normalized);
    const paste = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: data,
    });
    el.dispatchEvent(paste);
    // Lexical calls preventDefault() when it consumes the paste. If nothing
    // handled it, fall back to execCommand for plain contenteditables.
    if (paste.defaultPrevented) return true;
    if (document.execCommand("insertText", false, normalized)) return true;
    // Nothing was written. If a replace was set up, its characters are still
    // sitting selected in a live composer, one keystroke from disappearing
    // without anything having taken their place. Put the caret back at the end
    // of them and leave the text exactly as the agent typed it.
    if (selected) collapseSelection();
    return false;
  }
  return false;
};

/**
 * Replaces everything in the contenteditable `el` with `text`: selects all of
 * its contents and hands the text over through the same synthetic paste as
 * `insertTextAtCaret`, so the old draft leaves in the same edit that brings the
 * new one in. Does NOT focus the element - the caller decides - and does not
 * check that anything was written: a paste the editor accepted without
 * changing a thing still reports true, so the caller reads the result back.
 * False when `el` is not a contenteditable or nothing handled the paste.
 */
export const replaceAllText = (el: HTMLElement, text: string): boolean => {
  if (!el.isContentEditable) return false;
  const selection = window.getSelection();
  if (!selection) return false;

  const range = document.createRange();
  range.selectNodeContents(el);
  selection.removeAllRanges();
  selection.addRange(range);
  // The same reason as in selectBeforeCaret: Lexical re-reads the DOM's
  // selection on selectionchange, which the browser would only fire once this
  // task ends - after the paste has already been handled against whatever
  // Lexical last knew. Firing it now hands it the whole-root range first.
  document.dispatchEvent(new Event("selectionchange"));

  return insertTextAtCaret(el, text);
};

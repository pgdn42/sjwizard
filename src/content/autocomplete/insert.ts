// Writing text into an editor the extension does not own.
//
// Both primitives below are lifted verbatim from the original cxone.ts
// insertion path: they were tuned against the real CXone reply box, so they
// stay exactly as they were. The only change is the seam - the caller passes
// the element and decides about focus, because the autocomplete inserts into
// the element the user is already typing in and must not steal focus.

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
 * Inserts `text` at `el`'s caret, replacing the selection if there is one.
 * Does NOT focus the element - the caller decides. Returns false when the
 * element is not an editable this module knows how to write to.
 */
export const insertTextAtCaret = (el: HTMLElement, text: string): boolean => {
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    setNativeValue(el, el.value.slice(0, start) + text + el.value.slice(end));
    const caret = start + text.length;
    el.setSelectionRange(caret, caret);
    return true;
  }

  if (el.isContentEditable) {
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
    return document.execCommand("insertText", false, normalized);
  }
  return false;
};

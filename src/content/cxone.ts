// SJ Wizard - CXone Agent content script.
// Receives chat template text from the side panel and inserts it into the
// chat reply box of the CXone Agent Workspace.

const isVisible = (el: HTMLElement): boolean => {
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return false;
  const style = window.getComputedStyle(el);
  return style.visibility !== "hidden" && style.display !== "none";
};

const findChatInput = (): HTMLElement | null => {
  // 1. If an editable element is already focused, use it.
  const active = document.activeElement as HTMLElement | null;
  if (
    active &&
    (active instanceof HTMLTextAreaElement ||
      (active instanceof HTMLInputElement && active.type === "text") ||
      active.isContentEditable)
  ) {
    return active;
  }

  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>(
      'textarea, input[type="text"], [contenteditable="true"]'
    )
  ).filter(isVisible);

  // 2. Prefer elements whose labels suggest a chat/reply composer.
  const hints = ["message", "reply", "chat", "meddelande", "svar", "editor"];
  const hinted = candidates.find((el) => {
    const label = [
      el.getAttribute("placeholder"),
      el.getAttribute("aria-label"),
      el.getAttribute("data-testid"),
      el.getAttribute("id"),
    ]
      .join(" ")
      .toLowerCase();
    return hints.some((hint) => label.includes(hint));
  });
  if (hinted) return hinted;

  // 3. Fall back to the largest visible editable element - the reply box is
  //    by far the biggest one on the page.
  return (
    candidates.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return rb.width * rb.height - ra.width * ra.height;
    })[0] || null
  );
};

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

const insertText = (text: string): boolean => {
  const el = findChatInput();
  if (!el) return false;
  el.focus();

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

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "INSERT_CHAT_TEXT" && typeof message.payload === "string") {
    const success = insertText(message.payload);
    if (!success) {
      console.warn("SJ Wizard: Could not find the chat input field.");
    }
    sendResponse({ success });
  }
});

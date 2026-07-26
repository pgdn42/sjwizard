// SJ Wizard - CXone Agent content script.
// Receives chat template text from the side panel and inserts it into the
// chat reply box of the CXone Agent Workspace, and runs the ghost-text
// autocomplete on top of that same reply box.
//
// This file is also loaded as a plain page script by the localhost harness,
// where none of the extension APIs exist - so every chrome.* access is
// guarded and the file must stay free of imports after bundling.

import { initAutocomplete } from "./autocomplete/controller";
import {
  SAMPLE_MIRROR,
  staticProvider,
  storageProvider,
} from "./autocomplete/corpus";
import { insertTextAtCaret } from "./autocomplete/insert";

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

const insertText = (text: string): boolean => {
  const el = findChatInput();
  if (!el) return false;
  el.focus();
  return insertTextAtCaret(el, text);
};

/**
 * Both copies of this script can end up on the same localhost page: the one
 * the extension injects and the one the harness loads by script tag. They live
 * in different JavaScript worlds, so a window flag alone cannot see the other -
 * documentElement is shared between the worlds, and is what actually settles
 * the race. Whoever claims it first owns the ghost; the loser stays quiet
 * rather than drawing a second one.
 */
const BOOT_ATTRIBUTE = "data-sjw-ac-booted";

const claimBoot = (): boolean => {
  const global = window as unknown as Record<string, unknown>;
  if (global.__sjwAcBooted) return false;
  const root = document.documentElement;
  if (root.hasAttribute(BOOT_ATTRIBUTE)) return false;
  global.__sjwAcBooted = true;
  root.setAttribute(BOOT_ATTRIBUTE, "1");
  return true;
};

const bootAutocomplete = async (): Promise<void> => {
  const storage = storageProvider();
  let mirror = null;
  try {
    mirror = await storage.getMirror();
  } catch {
    mirror = null;
  }
  // With no corpus from the panel, localhost falls back to the sample one, so
  // the harness works with no extension - and without ever masking an empty
  // corpus on the real site.
  const useSample =
    (!mirror || mirror.templates.length === 0) &&
    location.hostname === "localhost";

  try {
    initAutocomplete(useSample ? staticProvider(SAMPLE_MIRROR) : storage);
  } catch (error) {
    console.warn("SJ Wizard: chat autocomplete did not start.", error);
  }
};

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "INSERT_CHAT_TEXT" && typeof message.payload === "string") {
      const success = insertText(message.payload);
      if (!success) {
        console.warn("SJ Wizard: Could not find the chat input field.");
      }
      sendResponse({ success });
    }
  });
}

if (claimBoot()) void bootAutocomplete();

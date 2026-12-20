// SJ Wizard - CXone Agent content script.
// Receives chat template text from the side panel and inserts it into the
// chat reply box of the CXone Agent Workspace, runs the ghost-text autocomplete
// on top of that same reply box, captures the chat transcript beside it, and
// reads or replaces the draft in it for the panel's Assistant module.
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
import { startCapture } from "./capture/observer";
import { createHistoryStore, historyArea } from "./capture/store";
import { readChatText, replaceChatText } from "./composer";
import type { ReplaceChatTextResponse } from "../assist/types";

// The Assistant module's message types, restated rather than imported: the
// contract in src/assist/types.ts is only ever imported type-only from here, so
// that nothing from the panel side is bundled into this classic script.
const READ_CHAT_TEXT = "READ_CHAT_TEXT";
const REPLACE_CHAT_TEXT = "REPLACE_CHAT_TEXT";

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
 * Hands the replace-capable insert to the local harness so it can be driven by
 * hand: what Lexical does with a selection the extension made, rather than the
 * user, is the one thing about it that no unit test can answer. Same localhost
 * condition as the sample corpus below, so it exists on the harness page and
 * nowhere near a real conversation.
 *
 * Only reachable when the harness loads the built script itself ("Enable
 * standalone ghost"): the copy the extension injects runs in an isolated world
 * whose window the page cannot see.
 *
 *   __sjwInsertProbe("God morgon", 3)  // swallows the 3 chars before the caret
 */
if (location.hostname === "localhost") {
  const global = window as unknown as Record<string, unknown>;
  global.__sjwInsertProbe = (text: string, replaceCharsBefore = 0): boolean => {
    const el = findChatInput();
    if (!el) return false;
    // Only when it is not already the focused element: refocusing a composer
    // is a good way to lose the very caret the probe is about to replace from.
    if (document.activeElement !== el) el.focus();
    return insertTextAtCaret(el, text, replaceCharsBefore);
  };
}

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

/**
 * Starts capturing the chat transcript: one store for the tab, a sweep of
 * whatever the last shift left behind, and the observer that feeds it.
 *
 * Exactly one store, because its calls are serialized on the instance - the
 * sweep and the observer's first batch overlap by design, and a second store
 * would let them race for the payload they both rewrite whole. Both calls are
 * fire and forget, which is the contract the store states.
 */
const bootCapture = (): void => {
  const store = createHistoryStore(historyArea());
  void store.pruneExpired(Date.now());
  startCapture(store);
};

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "INSERT_CHAT_TEXT" && typeof message.payload === "string") {
      const success = insertText(message.payload);
      if (!success) {
        console.warn("SJ Wizard: Could not find the chat input field.");
      }
      sendResponse({ success });
      return;
    }

    if (message?.type === READ_CHAT_TEXT) {
      sendResponse(readChatText());
      return;
    }

    if (
      message?.type === REPLACE_CHAT_TEXT &&
      typeof message.payload === "string" &&
      typeof message.expected === "string" &&
      (message.contactNo === null || typeof message.contactNo === "string")
    ) {
      // The replace waits for Lexical to reconcile before it can say whether it
      // worked, so the answer goes out later and the channel is held open by
      // returning true. A throw anywhere in it is a write that did not happen.
      replaceChatText({
        payload: message.payload,
        expected: message.expected,
        contactNo: message.contactNo,
      })
        .catch((error): ReplaceChatTextResponse => {
          console.warn("SJ Wizard: could not replace the chat draft.", error);
          return { success: false, reason: "write-failed" };
        })
        .then(sendResponse);
      return true;
    }
  });
}

if (claimBoot()) {
  void bootAutocomplete();
  // Its own guard, after the ghost and never in front of it: the capture is a
  // passive reader, and nothing it can fail at is worth costing the agent the
  // feature they actually type against.
  try {
    bootCapture();
  } catch (error) {
    console.warn("SJ Wizard: chat capture did not start.", error);
  }
}

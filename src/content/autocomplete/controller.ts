// The state machine behind the ghost: find the composer, watch it, offer a
// completion, and insert it when - and only when - the user presses Tab.
//
// Everything here is defensive on purpose. This runs inside somebody else's
// application, on a DOM that changes under it, so no listener is ever allowed
// to throw: a failure hides the ghost and returns to idle, and the agent keeps
// typing as if the extension were not installed.

import {
  readCaretContext,
  type CaretContext,
  type CaretWindows,
} from "./caret";
import type { CorpusProvider } from "./corpus";
import { destroyGhost, hideGhost, isGhostVisible, showGhost } from "./ghost";
import { insertTextAtCaret } from "./insert";
import { buildIndex, match, nextSegment } from "./matcher";
import type { CorpusIndex, Lang } from "./types";

/** Logs which element was attached to. Turned on to learn CXone's real DOM. */
const DEBUG = false;

/** Attribute values that mark an editable as a message composer. */
const HINTS = ["message", "reply", "chat", "meddelande", "svar", "editor"];

const EDITABLE_SELECTOR = 'textarea, input[type="text"], [contenteditable="true"]';

/** How long DOM churn has to settle before the attached element is re-checked. */
const MUTATION_DEBOUNCE_MS = 100;

/** Stands in for the newline the accepted text really carries. */
const NEWLINE_GLYPH = "⏎ ";

/**
 * Marks a suggestion that replaces the text in front of the caret rather than
 * adding to it - the arrow reads as "this code becomes that", which is the one
 * thing about a trigger the agent has to be able to see before pressing Tab.
 */
const TRIGGER_ARROW = " → ";

/**
 * A suggestion as one line of ghost text: every newline drawn as a glyph.
 *
 * The overlay is a single `white-space: pre` div outside the editor, so a real
 * newline in it would break out of the caret's line and draw across the page.
 * Anything that can span sentences - a chained segment, a whole flagged
 * template, a trigger's whole content - goes through here first. Single-line
 * text comes back unchanged, which is why the ordinary completion can use it
 * too. Exported for its unit test; the controller is otherwise DOM-bound.
 */
export const displayify = (text: string): string =>
  text.replace(/\n/g, NEWLINE_GLYPH);

interface Pending {
  /** Exactly what Tab inserts - separator included when chaining. */
  insert: string;
  /** What the ghost draws. Same thing, with newlines shown as a glyph. */
  display: string;
  /**
   * Characters immediately in front of the caret that accepting has to swallow:
   * the trigger code that summoned this suggestion. 0 for everything else,
   * which only ever adds text.
   */
  replaceLength: number;
  /**
   * The match windows this suggestion was computed against. Carried here rather
   * than alongside, so the text they belong to cannot drift away from them:
   * accept re-reads the caret and refuses to insert unless both still match.
   */
  windows: CaretWindows;
  templateId: string;
  language: Lang;
  segmentIndex: number;
}

/**
 * Starts the autocomplete against `provider`'s corpus. Returns a teardown
 * function that removes every listener, observer and node it created.
 */
export function initAutocomplete(provider: CorpusProvider): () => void {
  let index: CorpusIndex | null = null;
  let enabled = true;
  let attached: HTMLElement | null = null;
  let pending: Pending | null = null;
  /** Set by Escape, cleared by the next keystroke that changes the text. */
  let suppressed = false;
  let composing = false;
  /** True between an accepted completion and the frame that follows it. */
  let accepting = false;
  let lastText = "";
  /** Where the ghost was drawn, so a pure re-layout can be told apart. */
  let anchorKey: string | null = null;
  let repositionRaf = 0;
  let chainTimer = 0;
  let mutationTimer = 0;
  let torn = false;

  // --- helpers -------------------------------------------------------------

  const guard =
    <A extends unknown[]>(fn: (...args: A) => void) =>
    (...args: A): void => {
      try {
        fn(...args);
      } catch (error) {
        if (DEBUG) console.debug("[sjw-ac] listener failed:", error);
        try {
          idle();
        } catch {
          // Nothing left to do; never throw out of a listener.
        }
      }
    };

  const idle = (): void => {
    pending = null;
    anchorKey = null;
    hideGhost();
  };

  /**
   * The fingerprint that decides whether the composer was edited. Character
   * changes always show up in it; purely structural ones do not - splitting a
   * paragraph or merging two lines leaves `textContent` identical, so an edit
   * like that can leave a suggestion on screen a moment longer than it deserves.
   * Harmless on the display side, and the dangerous half is backstopped where
   * it matters: accept() re-reads the caret and refuses to insert unless the
   * live match windows still equal the ones the suggestion was computed from.
   */
  const readText = (el: HTMLElement): string =>
    el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement
      ? el.value
      : el.textContent ?? "";

  const anchorKeyOf = (context: CaretContext): string =>
    `${Math.round(context.x)}|${Math.round(context.y)}|${context.windows.strict}`;

  /** The suggestion belongs to one exact pair of windows, so both have to still
   *  be what they were - neither one alone speaks for the other. */
  const sameWindows = (a: CaretWindows, b: CaretWindows): boolean =>
    a.strict === b.strict && a.soft === b.soft;

  // --- composer discovery --------------------------------------------------

  const isEditable = (el: HTMLElement): boolean =>
    el instanceof HTMLTextAreaElement ||
    (el instanceof HTMLInputElement && el.type === "text") ||
    el.isContentEditable;

  const isVisible = (el: HTMLElement): boolean => {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    const style = window.getComputedStyle(el);
    return style.visibility !== "hidden" && style.display !== "none";
  };

  const area = (el: HTMLElement): number => {
    const rect = el.getBoundingClientRect();
    return rect.width * rect.height;
  };

  const hasHint = (el: HTMLElement): boolean => {
    const label = [
      el.getAttribute("placeholder"),
      el.getAttribute("aria-label"),
      el.getAttribute("data-testid"),
      el.getAttribute("id"),
    ]
      .join(" ")
      .toLowerCase();
    return HINTS.some((hint) => label.includes(hint));
  };

  /** The reply box is by far the biggest editable on the page - a hintless
   *  search field never is, which is exactly what keeps them apart. */
  const isLargestEditable = (el: HTMLElement): boolean => {
    const own = area(el);
    if (own <= 0) return false;
    const editables = document.querySelectorAll<HTMLElement>(EDITABLE_SELECTOR);
    for (const other of Array.from(editables)) {
      if (other === el || !isVisible(other)) continue;
      if (area(other) > own) return false;
    }
    return true;
  };

  const qualifies = (el: HTMLElement): boolean =>
    isEditable(el) && isVisible(el) && (hasHint(el) || isLargestEditable(el));

  const attach = (el: HTMLElement): void => {
    if (attached === el) return;
    detach();
    attached = el;
    lastText = readText(el);
    suppressed = false;
    el.addEventListener("input", onInput);
    el.addEventListener("compositionstart", onCompositionStart);
    el.addEventListener("compositionend", onCompositionEnd);
    if (DEBUG) {
      console.debug("[sjw-ac] attached:", el.tagName.toLowerCase(), {
        placeholder: el.getAttribute("placeholder"),
        ariaLabel: el.getAttribute("aria-label"),
        testId: el.getAttribute("data-testid"),
        id: el.getAttribute("id"),
        className: el.getAttribute("class"),
      });
    }
  };

  const detach = (): void => {
    if (!attached) return;
    attached.removeEventListener("input", onInput);
    attached.removeEventListener("compositionstart", onCompositionStart);
    attached.removeEventListener("compositionend", onCompositionEnd);
    attached = null;
    composing = false;
    suppressed = false;
    idle();
  };

  // --- suggesting ----------------------------------------------------------

  /** True while the caret is somewhere inside the composer's box; a scrolled
   *  editor must not leave a ghost floating over the rest of the page. */
  const caretInView = (el: HTMLElement, context: CaretContext): boolean => {
    const rect = el.getBoundingClientRect();
    return context.y + context.height > rect.top - 2 && context.y < rect.bottom + 2;
  };

  const paint = (context: CaretContext): void => {
    if (!pending || !attached) return;
    showGhost(
      { x: context.x, y: context.y, height: context.height },
      pending.display,
      attached,
      context.maxRightX
    );
    anchorKey = anchorKeyOf(context);
  };

  /**
   * The sentence that follows `after` in its template, dressed as a suggestion,
   * or null at the end of the template. Two paths arrive here - accepting a
   * completion, and typing one out in full - and they have to offer the same
   * thing, so they share this.
   */
  const chainedPending = (
    after: { templateId: string; language: Lang; segmentIndex: number },
    context: CaretContext
  ): Pending | null => {
    if (!index) return null;
    const next = nextSegment(
      index,
      after.templateId,
      after.language,
      after.segmentIndex
    );
    if (!next) return null;
    return {
      insert: next.separator + next.text,
      // The glyph is what the newline looks like; `insert` keeps the real one.
      // The separator in front and the newlines inside are the same problem -
      // a flagged template hands back its whole remainder here, newlines and
      // all - so both are drawn the same way.
      display:
        (next.separator === "\n" ? NEWLINE_GLYPH : next.separator) +
        displayify(next.text),
      replaceLength: 0,
      windows: context.windows,
      templateId: after.templateId,
      language: after.language,
      segmentIndex: next.segmentIndex,
    };
  };

  const update = (): void => {
    if (!enabled || !attached || !index || composing || suppressed) {
      idle();
      return;
    }
    const context = readCaretContext(attached);
    if (!context || context.textAfter || !caretInView(attached, context)) {
      idle();
      return;
    }
    // The matcher enforces the minimum window length and returns null below it.
    const hit = match(index, context.windows);
    if (!hit) {
      idle();
      return;
    }
    const origin = {
      windows: context.windows,
      templateId: hit.templateId,
      language: hit.language,
      segmentIndex: hit.segmentIndex,
    };
    // Three shapes, told apart in this order.
    //
    // A trigger stands for a whole template and accepting it swallows the code
    // that summoned it, so it carries the matcher's replace length through to
    // accept() and wears the arrow that says the typed text is about to go.
    //
    // A completion is the ordinary case: the untyped remainder, appended.
    //
    // An empty completion is not a miss: it means the window already reached
    // the end of the segment, because the agent typed the sentence out in full.
    // That is the same place accepting a completion lands, so it earns the same
    // offer - the template's next sentence.
    const suggestion: Pending | null =
      hit.kind === "trigger"
        ? {
            ...origin,
            insert: hit.completion,
            display: TRIGGER_ARROW + displayify(hit.completion),
            replaceLength: hit.replaceLength,
          }
        : hit.completion
          ? {
              ...origin,
              insert: hit.completion,
              // Identical to the completion unless a flagged template extended
              // it past the end of its first sentence.
              display: displayify(hit.completion),
              replaceLength: 0,
            }
          : chainedPending(hit, context);
    if (!suggestion) {
      idle();
      return;
    }
    pending = suggestion;
    paint(context);
  };

  // --- accepting -----------------------------------------------------------

  const accept = (): void => {
    if (!attached || !pending) return;
    const el = attached;
    const accepted = pending;

    // A visible ghost is not proof that the suggestion still fits. Visibility
    // rests on edit signals, and an application can rewrite its own composer
    // without either of them - a restored draft, an assist injection, a late
    // re-render. So the caret is read again here and has to still stand exactly
    // where the suggestion was computed. Whatever else goes wrong, text is
    // never spliced into a live customer message on a stale premise.
    //
    // The same check is what makes `replaceLength` safe to act on: both windows
    // still matching means the characters in front of the caret are the ones
    // the match was made against, so the replace can only swallow the trigger
    // code the agent typed.
    const before = readCaretContext(el);
    if (
      !before ||
      before.textAfter ||
      !sameWindows(before.windows, accepted.windows)
    ) {
      idle();
      return;
    }

    accepting = true;
    let inserted = false;
    try {
      inserted = insertTextAtCaret(el, accepted.insert, accepted.replaceLength);
    } catch (error) {
      if (DEBUG) console.debug("[sjw-ac] insert failed:", error);
    } finally {
      idle();
    }
    if (!inserted) {
      // Nothing went in: leave no half state behind, and above all do not stay
      // in the accepting mode that mutes the input handler.
      accepting = false;
      return;
    }
    lastText = readText(el);

    // Lexical reconciles the paste in its own update cycle, so neither the text
    // nor the caret can be trusted until that has run. A timeout rather than an
    // animation frame on purpose: frames stop being served to a page the
    // browser is not painting, and this must not be able to strand `accepting`.
    chainTimer = window.setTimeout(() => {
      chainTimer = 0;
      accepting = false;
      try {
        if (torn || attached !== el) return;
        lastText = readText(el);
        if (!enabled || suppressed) return;
        const context = readCaretContext(el);
        if (!context || context.textAfter || !caretInView(el, context)) return;
        const chained = chainedPending(accepted, context);
        if (!chained) return;
        pending = chained;
        paint(context);
      } catch (error) {
        if (DEBUG) console.debug("[sjw-ac] chaining failed:", error);
        idle();
      }
    }, 0);
  };

  // --- listeners -----------------------------------------------------------

  const onFocusIn = guard((event: Event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (!enabled) return;
    if (!qualifies(target)) {
      if (attached && target !== attached) detach();
      return;
    }
    attach(target);
  });

  const onFocusOut = guard((event: Event) => {
    if (event.target === attached) detach();
  });

  /** True when the composer's text moved on since the last pass. Also clears
   *  an Escape: typing something new is how the agent asks for a suggestion
   *  again. */
  const consumeTextChange = (): boolean => {
    if (!attached) return false;
    const text = readText(attached);
    if (text === lastText) return false;
    lastText = text;
    suppressed = false;
    return true;
  };

  const onInput = guard(() => {
    if (!enabled || !attached || accepting) return;
    // An input event that changed no text is the editor echoing its own update
    // - right after an accepted completion, typically. A chained suggestion is
    // not derived from the window, so recomputing would throw it away for
    // nothing.
    if (!consumeTextChange() && isGhostVisible()) return;
    update();
  });

  const onCompositionStart = guard(() => {
    composing = true;
    idle();
  });

  const onCompositionEnd = guard(() => {
    composing = false;
    update();
  });

  // Capture phase, so Tab and Escape are claimed before the page's own
  // handlers - but only while there is a ghost to act on. Every other key, and
  // every key when nothing is showing, passes through untouched.
  const onKeyDown = guard((event: KeyboardEvent) => {
    if (!enabled || !isGhostVisible() || !pending) return;
    if (event.isComposing || event.keyCode === 229) return;

    if (
      event.key === "Tab" &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      accept();
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      suppressed = true;
      idle();
    }
  });

  // Two jobs, told apart by whether the text moved on.
  //
  // Changed: this was an edit. Lexical answers a good half of them by
  // preventing the default and applying its own update, and then no input
  // event ever fires - the caret landing on new text is the only signal there
  // is, so the suggestion is recomputed from here as well.
  //
  // Unchanged: the caret moved on its own (click, arrow key, range selection)
  // and the suggestion is stale. Unless the windows before the caret are still
  // the ones the ghost was drawn for, in which case only the geometry moved -
  // an editor re-rendering its own DOM after an insertion - and the ghost
  // follows instead of dying.
  const onSelectionChange = guard(() => {
    if (accepting || !attached || !enabled || composing) return;
    if (consumeTextChange()) {
      update();
      return;
    }
    if (!isGhostVisible() || !pending) return;
    const context = readCaretContext(attached);
    if (
      !context ||
      !sameWindows(context.windows, pending.windows) ||
      context.textAfter ||
      !caretInView(attached, context)
    ) {
      idle();
      return;
    }
    if (anchorKeyOf(context) !== anchorKey) paint(context);
  });

  const onVisibilityChange = guard(() => {
    if (document.hidden) idle();
  });

  // Scrolling and resizing move the caret on screen but change nothing about
  // the suggestion, so the ghost follows instead of disappearing.
  const onViewportChange = guard(() => {
    if (!isGhostVisible() || repositionRaf) return;
    repositionRaf = requestAnimationFrame(() => {
      repositionRaf = 0;
      try {
        if (torn || !isGhostVisible() || !attached || !pending) return;
        const context = readCaretContext(attached);
        if (!context || context.textAfter || !caretInView(attached, context)) {
          idle();
          return;
        }
        paint(context);
      } catch (error) {
        if (DEBUG) console.debug("[sjw-ac] reposition failed:", error);
        idle();
      }
    });
  });

  // CXone swaps the whole composer when the agent changes contact. Nothing
  // announces it, so the attached element is re-checked after DOM churn; the
  // next focusin attaches to whatever replaced it.
  const observer = new MutationObserver(() => {
    if (mutationTimer) return;
    mutationTimer = window.setTimeout(() => {
      mutationTimer = 0;
      try {
        if (attached && !attached.isConnected) detach();
      } catch (error) {
        if (DEBUG) console.debug("[sjw-ac] re-check failed:", error);
      }
    }, MUTATION_DEBOUNCE_MS);
  });

  // --- corpus + enabled ----------------------------------------------------

  const setEnabled = (value: boolean): void => {
    if (enabled === value) return;
    enabled = value;
    if (!enabled) {
      detach();
      return;
    }
    // Re-enabled while the composer is still focused: pick it back up now
    // rather than waiting for a focus change that may never come.
    const active = document.activeElement;
    if (active instanceof HTMLElement && qualifies(active)) attach(active);
  };

  const unsubscribeMirror = provider.onMirrorChange((mirror) => {
    try {
      index = buildIndex(mirror);
    } catch (error) {
      if (DEBUG) console.debug("[sjw-ac] corpus rebuild failed:", error);
      index = null;
    }
    idle();
  });

  const unsubscribeEnabled = provider.onEnabledChange((value) => {
    try {
      setEnabled(value);
    } catch (error) {
      if (DEBUG) console.debug("[sjw-ac] toggle failed:", error);
    }
  });

  void (async () => {
    try {
      const mirror = await provider.getMirror();
      if (!torn && mirror) index = buildIndex(mirror);
    } catch (error) {
      if (DEBUG) console.debug("[sjw-ac] corpus load failed:", error);
    }
    try {
      const value = await provider.getEnabled();
      if (!torn) setEnabled(value);
    } catch (error) {
      if (DEBUG) console.debug("[sjw-ac] setting load failed:", error);
    }
  })();

  // --- wiring --------------------------------------------------------------

  window.addEventListener("focusin", onFocusIn, true);
  window.addEventListener("focusout", onFocusOut, true);
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("scroll", onViewportChange, true);
  window.addEventListener("resize", onViewportChange);
  document.addEventListener("selectionchange", onSelectionChange);
  document.addEventListener("visibilitychange", onVisibilityChange);
  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }

  return () => {
    torn = true;
    unsubscribeMirror();
    unsubscribeEnabled();
    observer.disconnect();
    if (mutationTimer) clearTimeout(mutationTimer);
    if (chainTimer) clearTimeout(chainTimer);
    if (repositionRaf) cancelAnimationFrame(repositionRaf);
    window.removeEventListener("focusin", onFocusIn, true);
    window.removeEventListener("focusout", onFocusOut, true);
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("scroll", onViewportChange, true);
    window.removeEventListener("resize", onViewportChange);
    document.removeEventListener("selectionchange", onSelectionChange);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    detach();
    destroyGhost();
  };
}

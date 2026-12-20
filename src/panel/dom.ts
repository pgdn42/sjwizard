import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";

export const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(" ");

/** The old way, for when the clipboard is refused, such as while another window has the focus. */
function copyBySelection(text: string): boolean {
  if (typeof document.execCommand !== "function") return false;
  const before = document.activeElement;
  const area = document.createElement("textarea");
  area.value = text;
  area.style.cssText = "position:fixed;opacity:0;pointer-events:none";
  document.body.append(area);
  area.select();
  const copied = document.execCommand("copy");
  area.remove();
  if (before instanceof HTMLElement) before.focus({ preventScroll: true });
  return copied;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyBySelection(text);
  }
}

// From here there is room for the settings beside the panel.
const WIDE = "(min-width: 900px)";
const onWidth = (changed: () => void) => {
  const query = window.matchMedia?.(WIDE);
  query?.addEventListener("change", changed);
  return () => query?.removeEventListener("change", changed);
};
export const useWide = () => useSyncExternalStore(onWidth, () => window.matchMedia?.(WIDE).matches ?? false);

const canMorph = () =>
  typeof document.startViewTransition === "function" &&
  !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Changes the page with its parts moving to their new places, where the browser
 * can do that. The parts are named in the stylesheets, and only while
 * `data-morphing` is set: a name makes a stacking context, which would put menus
 * behind their neighbours. Resolves when everything stands still.
 */
export async function morph(change: () => void): Promise<void> {
  if (!canMorph()) {
    change();
    return;
  }
  const page = document.documentElement;
  page.dataset.morphing = "";
  try {
    const transition = document.startViewTransition(() => flushSync(change));
    // Skipped, as in a hidden window, is as good as finished.
    transition.ready.catch(() => {});
    await transition.finished;
  } catch {
    // The change itself has been made all the same.
  } finally {
    delete page.dataset.morphing;
  }
}

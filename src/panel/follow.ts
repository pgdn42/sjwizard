// For what floats above the panel and belongs to something in it: the guide's
// bubble and the menu at the caret.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

const same = <T extends object>(a: T | null, b: T | null) =>
  a === b || (a !== null && b !== null && (Object.keys(b) as (keyof T)[]).every((key) => a[key] === b[key]));

/**
 * What `measure` says, kept up to date. It is asked every frame, because things
 * also move when a text grows or a module opens, and no event tells about that.
 * Only for what is on screen for a moment.
 */
export function useFollow<T extends object>(measure: () => T | null): T | null {
  const [now, setNow] = useState<T | null>(null);
  const latest = useRef(measure);
  latest.current = measure;
  const update = useCallback(() => {
    const next = latest.current();
    setNow((before) => (same(before, next) ? before : next));
  }, []);

  useLayoutEffect(update);
  useEffect(() => {
    let frame = requestAnimationFrame(function follow() {
      update();
      frame = requestAnimationFrame(follow);
    });
    return () => cancelAnimationFrame(frame);
  }, [update]);
  return now;
}

/** The theme and typeface around an element. Outside the panel nothing else gives them. */
export const lookOf = (element: Element) => ({
  theme: element.closest("[data-theme]")?.getAttribute("data-theme") ?? undefined,
  font: getComputedStyle(element).fontFamily,
});

export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));

/** A menu's rows have ids, for the text area to say which one is chosen. */
export const rowId = (menuId: string, index: number) => `${menuId}-${index}`;

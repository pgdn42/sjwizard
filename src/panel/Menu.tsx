import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

const GAP = 3;

interface MenuProps {
  /** The button that opened it; the menu hangs from its right edge. */
  anchor: HTMLElement;
  label: string;
  onClose: () => void;
  children: ReactNode;
}

/** Outside the panel's scrolling parts, where it would be cut off at their edges. */
export function Menu({ anchor, label, onClose, children }: MenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const at = anchor.getBoundingClientRect();
    const below = at.bottom + GAP;
    const fits = below + menu.offsetHeight <= window.innerHeight - GAP;
    menu.style.top = `${fits ? below : Math.max(GAP, at.top - GAP - menu.offsetHeight)}px`;
    // A module at the left edge has its button there too.
    const left = Math.max(GAP, at.right - menu.offsetWidth);
    menu.style.left = `${left}px`;
    menu.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  }, [anchor]);

  useEffect(() => {
    const isOutside = (target: EventTarget | null) =>
      target instanceof Node && !ref.current?.contains(target) && !anchor.contains(target);
    const onOutside = (e: Event) => {
      if (isOutside(e.target)) close.current();
    };
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close.current();
      anchor.focus();
    };
    const onResize = () => close.current();
    document.addEventListener("pointerdown", onOutside, true);
    document.addEventListener("keydown", onKeyDown, true);
    // It is placed once, so it closes rather than float away from its button.
    document.addEventListener("scroll", onOutside, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointerdown", onOutside, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("scroll", onOutside, true);
      window.removeEventListener("resize", onResize);
    };
  }, [anchor]);

  const onArrow = (e: KeyboardEvent) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const items = [...(ref.current?.querySelectorAll<HTMLElement>("button") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    items[(at + step + items.length) % items.length]?.focus();
  };

  return createPortal(
    <div ref={ref} className="p-menu" role="menu" aria-label={label} onKeyDown={onArrow}>
      {children}
    </div>,
    document.body
  );
}

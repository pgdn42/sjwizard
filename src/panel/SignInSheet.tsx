import { useEffect, useRef, type ComponentType } from "react";
import type { SignInProps } from "./ports";

interface SheetProps {
  SignIn: ComponentType<SignInProps>;
  isNew: boolean;
  onDone: () => void;
  onClose: () => void;
}

/** The sign-in form over the panel. Whatever was open under it is still there after. */
export function SignInSheet({ SignIn, isNew, onDone, onClose }: SheetProps) {
  const sheet = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    const before = document.activeElement;
    if (!sheet.current?.contains(before)) sheet.current?.focus();
    // Ahead of what lies under it, or the same Escape would close that too.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close.current();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  return (
    <div className="p-cover">
      <div ref={sheet} className="p-sheet" role="dialog" aria-modal="true" aria-label={isNew ? "Skapa konto" : "Logga in"} tabIndex={-1}>
        <SignIn isNew={isNew} onDone={onDone} onCancel={onClose} />
      </div>
    </div>
  );
}

import { useEffect, useRef, useState } from "react";

const SAVE_AFTER_MS = 700;

/**
 * A text field that saves by itself: after a pause, on leaving it, and when the
 * page it is on closes. Never for each key, since every save is a write.
 */
export function useDraft(stored: string, save: (value: string) => void) {
  /** Null while nobody is typing, so that a change from another window shows. */
  const [draft, setDraft] = useState<string | null>(null);
  const pending = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const value = pending.current?.trim();
    pending.current = null;
    if (value !== undefined && value !== stored.trim()) save(value);
  };
  const latestFlush = useRef(flush);
  useEffect(() => {
    latestFlush.current = flush;
  });
  useEffect(() => () => latestFlush.current(), []);

  return {
    value: draft ?? stored,
    change(value: string) {
      setDraft(value);
      pending.current = value;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => latestFlush.current(), SAVE_AFTER_MS);
    },
    leave() {
      flush();
      setDraft(null);
    },
  };
}

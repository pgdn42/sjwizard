// The panel's values in localStorage, shared by every window that is open.
//
// Everything sits under `sjwizard:` because the web page's origin is shared with
// other sites. A value is read again before it is changed: another window may
// have written since, and tells us about that only afterwards.

import { isMap, type Plain } from "./stored";

type Stop = () => void;

const ROOT = "sjwizard:";

export function canStore(): boolean {
  try {
    window.localStorage.setItem(`${ROOT}probe`, "1");
    window.localStorage.removeItem(`${ROOT}probe`);
    return true;
  } catch {
    return false;
  }
}

export interface Cell<T> {
  /** Null when nothing is stored. Never throws. */
  read(): T | null;
  /** Throws when it could not be stored, and then nothing has changed. */
  write(value: T): void;
  /** Stores the value, or where that is not possible holds it while the page is open. */
  keep(value: T): void;
  /** Calls back shortly, and again after every change here or in another window. */
  watch(onChange: () => void): Stop;
}

/** `key` without the prefix. Make one cell per key and window: a cell tells its own watchers only. */
export function createCell<T>(name: string, isValid: (value: unknown) => value is T): Cell<T> {
  const key = ROOT + name;
  const watchers = new Set<() => void>();
  /** The last readable text, to go back to if what is stored breaks while we run. */
  let good: string | null = null;
  let held: T | null = null;

  const parse = (raw: string): T | null => {
    try {
      const value: unknown = JSON.parse(raw);
      return isValid(value) ? value : null;
    } catch {
      return null;
    }
  };

  /** Moves a broken value to where it can still be rescued from. False if there was no room. */
  const setAside = (raw: string): boolean => {
    try {
      window.localStorage.setItem(`${ROOT}broken:${name}:${Date.now()}`, raw);
      if (good === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, good);
      return true;
    } catch {
      return false;
    }
  };

  const read = (): T | null => {
    let raw: string | null;
    try {
      raw = window.localStorage.getItem(key);
    } catch {
      return held;
    }
    const value = raw === null ? null : parse(raw);
    if (raw === null || value !== null) {
      good = raw;
      return value ?? held;
    }
    console.warn(`SJ Wizard: ${key} could not be read and was set aside.`);
    setAside(raw);
    return good === null ? held : parse(good);
  };

  const write = (value: T) => {
    const before = window.localStorage.getItem(key);
    if (before !== null && parse(before) === null && !setAside(before)) {
      throw new Error(`${key} is broken, and there is no room to keep it.`);
    }
    const raw = JSON.stringify(value);
    if (raw !== before) window.localStorage.setItem(key, raw);
    good = raw;
    if (raw === before) return;
    held = null;
    watchers.forEach((notify) => notify());
  };

  return {
    read,
    write,
    keep(value) {
      try {
        write(value);
      } catch (error) {
        console.warn(`SJ Wizard: ${key} could not be stored.`, error);
        held = value;
        watchers.forEach((notify) => notify());
      }
    },
    watch(onChange) {
      let stopped = false;
      const notify = () =>
        queueMicrotask(() => {
          if (!stopped) onChange();
        });
      const onStorage = (event: StorageEvent) => {
        // No key: everything was cleared.
        if (event.key === key || event.key === null) notify();
      };
      watchers.add(notify);
      window.addEventListener("storage", onStorage);
      notify();
      return () => {
        stopped = true;
        watchers.delete(notify);
        window.removeEventListener("storage", onStorage);
      };
    },
  };
}

export const isList = (value: unknown): value is unknown[] => Array.isArray(value);

/** One owner's settings and templates. */
export interface Store {
  settings: Cell<Plain>;
  chat: Cell<unknown[]>;
  templates: Cell<unknown[]>;
}

export const createStore = (prefix: string): Store => ({
  settings: createCell(`${prefix}settings`, isMap),
  chat: createCell(`${prefix}chatTemplates`, isList),
  templates: createCell(`${prefix}templates`, isList),
});

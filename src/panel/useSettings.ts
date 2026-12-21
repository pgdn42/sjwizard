// The user's buttons, layouts and preferences: one stored object, shown live and
// saved in pieces.
//
// Two rules, both learned from this doc losing people's work:
//
// 1. Nothing is written until the stored settings have been read. The panel
//    used to render the defaults while it waited, and its own autosave then
//    stored them over the real ones.
// 2. A save carries only what changed, never the whole object. Every open panel
//    holds a copy, and a whole-object save from one of them undoes whatever
//    another has saved since.
//
// The layout a window shows is its own, so that two screens can show two. The
// stored one is only where a new window starts.

import { useCallback, useEffect, useRef, useState } from "react";
import type { CopyConfig, ModuleLayout, UserSettings } from "../types";
import type { Backend, Layout, Platform } from "./ports";
import { standardSettings } from "./standard";
import { soundSettings } from "./stored";

/** Long enough to gather a burst of changes, short enough to beat a closing panel. */
export const LAYOUT_SAVE_DELAY_MS = 600;

export type SettingsStatus = "loading" | "ready" | "error";

type Layouts = Record<string, ModuleLayout[]>;

/** Settings stored before these existed belong to somebody who knows the panel. */
const FROM_BEFORE = { welcomed: true, userName: "" };

const FALLBACK_LAYOUT_ID = "1";
const activeIdOf = (settings: UserSettings) => settings.activeLayoutId || FALLBACK_LAYOUT_ID;
const layoutOf = (settings: UserSettings, id: string): ModuleLayout[] =>
  settings.savedLayouts[id] ?? settings.savedLayouts[FALLBACK_LAYOUT_ID] ?? [];

export const STANDARD_LAYOUT = "Standard";
const ownName = (settings: UserSettings, id: string): string => {
  const name = settings.layoutNames?.[id]?.trim() ?? "";
  // There used to be three, called by their numbers until somebody named them.
  return name === id ? "" : name;
};

/**
 * The layouts to show. Settings from when there were always three have no list
 * of them: the ones in use or with a name of their own count, the others were
 * never anything but copies of the standard one.
 */
export function layoutsOf(settings: UserSettings, active = activeIdOf(settings)): Layout[] {
  const listed =
    settings.layoutOrder?.filter((id) => settings.savedLayouts[id]) ??
    Object.keys(settings.savedLayouts).filter((id) => id === active || ownName(settings, id));
  const ids = listed.includes(active) ? listed : [...listed, active];
  return ids.map((id) => ({ id, name: ownName(settings, id) || STANDARD_LAYOUT }));
}

const HERE_KEY = "sjwizard:layout";

/** The layout this window switched to, kept for as long as the window is open. */
function storedHere(uid: string): string | null {
  try {
    const stored = JSON.parse(sessionStorage.getItem(HERE_KEY) ?? "null") as { uid?: unknown; id?: unknown } | null;
    return stored?.uid === uid && typeof stored.id === "string" ? stored.id : null;
  } catch {
    return null;
  }
}

function storeHere(uid: string, id: string) {
  try {
    sessionStorage.setItem(HERE_KEY, JSON.stringify({ uid, id }));
  } catch {
    // Without storage the window still keeps it until it is reloaded.
  }
}

/** Removed elsewhere, or never there: then it is the stored one. */
const shownIn = (settings: UserSettings, here: string | null): string =>
  here && settings.savedLayouts[here] && (!settings.layoutOrder || settings.layoutOrder.includes(here))
    ? here
    : activeIdOf(settings);

/** `backend` and `kind` must keep their identity between renders. */
export function useSettings(uid: string | null, backend: Backend, kind: Platform["kind"]) {
  // Tagged with its owner, so one account's settings never count as another's.
  const [loaded, setLoaded] = useState<{ uid: string; settings: UserSettings } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saveFailed, setSaveFailed] = useState(false);
  const [layoutJustSaved, setLayoutJustSaved] = useState(false);

  /** The newest settings, so changes made in one tick build on each other. Null until read. */
  const latest = useRef<UserSettings | null>(null);
  /** Layouts changed here and not stored yet. */
  const pendingLayouts = useRef<Layouts>({});
  const layoutTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The layout this window shows; null until there is one to show. */
  const here = useRef<string | null>(null);

  const show = useCallback((owner: string, settings: UserSettings) => {
    latest.current = settings;
    setLoaded({ uid: owner, settings });
  }, []);

  const write = useCallback(async (owner: string, patch: Partial<UserSettings>) => {
    try {
      await backend.saveSettings(owner, patch);
      setSaveFailed(false);
      return true;
    } catch (error) {
      console.error("SJ Wizard: could not save the settings.", error);
      setSaveFailed(true);
      return false;
    }
  }, [backend]);

  const flushLayouts = useCallback(
    async (owner: string) => {
      if (layoutTimer.current) clearTimeout(layoutTimer.current);
      layoutTimer.current = null;
      const layouts = pendingLayouts.current;
      if (Object.keys(layouts).length === 0) return;
      pendingLayouts.current = {};
      if (await write(owner, { savedLayouts: layouts })) {
        setLayoutJustSaved(true);
        setTimeout(() => setLayoutJustSaved(false), 500);
      }
    },
    [write]
  );

  useEffect(() => {
    setFailed(false);
    setSaveFailed(false);
    here.current = null;
    if (!uid) {
      setLoaded(null);
      return;
    }
    here.current = storedHere(uid);

    const unsubscribe = backend.watchSettings(
      uid,
      (data) => {
        if (!data) {
          // The server says there is no doc: a new user. Storing the defaults
          // brings this listener straight back with them.
          backend.createSettings(uid, standardSettings(kind)).catch((error) => {
            console.error("SJ Wizard: could not create the settings.", error);
            setFailed(true);
          });
          return;
        }
        const stored: UserSettings = { ...standardSettings(kind), ...FROM_BEFORE, ...soundSettings(data) };
        setFailed(false);
        // Another window switching later does not switch this one, reloaded or not.
        if (here.current === null) {
          here.current = activeIdOf(stored);
          storeHere(uid, here.current);
        }
        show(uid, {
          ...stored,
          // A change still waiting to be stored outranks what the server has.
          savedLayouts: { ...stored.savedLayouts, ...pendingLayouts.current },
        });
      },
      (error) => {
        console.error("SJ Wizard: could not load the settings.", error);
        setFailed(true);
      }
    );

    // Closing the panel ends the page, pending timer and all.
    const onHide = () => {
      if (document.visibilityState === "hidden") void flushLayouts(uid);
    };
    document.addEventListener("visibilitychange", onHide);

    return () => {
      document.removeEventListener("visibilitychange", onHide);
      unsubscribe();
      void flushLayouts(uid);
      latest.current = null;
    };
  }, [uid, attempt, show, flushLayouts, backend, kind]);

  /** Shows the change at once and stores just that. Does nothing before the first read. */
  const save = (changes: Partial<UserSettings>) => {
    const current = latest.current;
    if (!uid || !current) return;
    const next = { ...current, ...changes };
    // Maps are stored key by key, so they are shown that way too.
    if (changes.copyConfig) next.copyConfig = { ...current.copyConfig, ...changes.copyConfig };
    if (changes.layoutNames) next.layoutNames = { ...current.layoutNames, ...changes.layoutNames };
    if (changes.savedLayouts) next.savedLayouts = { ...current.savedLayouts, ...changes.savedLayouts };
    show(uid, next);
    void write(uid, changes);
  };

  /** Changes the active layout now and stores it shortly after. */
  const changeLayout = (change: (layout: ModuleLayout[]) => ModuleLayout[]) => {
    const current = latest.current;
    if (!uid || !current) return;
    const id = shownIn(current, here.current);
    const next = change(layoutOf(current, id));
    pendingLayouts.current = { ...pendingLayouts.current, [id]: next };
    show(uid, { ...current, savedLayouts: { ...current.savedLayouts, [id]: next } });
    if (layoutTimer.current) clearTimeout(layoutTimer.current);
    layoutTimer.current = setTimeout(() => void flushLayouts(uid), LAYOUT_SAVE_DELAY_MS);
  };

  /** Starts as the standard one, and is switched to. */
  const addLayout = (name: string) => {
    const current = latest.current;
    if (!current || !name.trim()) return;
    const id = `layout-${Date.now().toString(36)}`;
    const order = [...layoutsOf(current, shownIn(current, here.current)).map((l) => l.id), id];
    goTo(id);
    save({
      savedLayouts: { [id]: layoutOf(standardSettings(kind), FALLBACK_LAYOUT_ID) },
      layoutNames: { [id]: name.trim() },
      layoutOrder: order,
      activeLayoutId: id,
    });
  };

  /**
   * Only takes it off the list, so that the way back is to put it on again.
   * The last one left cannot be removed, and then there is nothing to undo.
   */
  const removeLayout = (id: string): (() => void) | null => {
    const current = latest.current;
    const shown = current ? shownIn(current, here.current) : null;
    const before = current ? layoutsOf(current, shown!).map((l) => l.id) : [];
    const at = before.indexOf(id);
    if (!current || at < 0 || before.length < 2) return null;
    const left = before.filter((other) => other !== id);
    const neighbour = left[Math.max(0, at - 1)];
    const stored = activeIdOf(current);
    if (shown === id) goTo(neighbour);
    save({ layoutOrder: left, activeLayoutId: stored === id ? neighbour : stored });
    return () => {
      const now = latest.current && layoutsOf(latest.current, shownIn(latest.current, here.current)).map((l) => l.id);
      if (!now || now.includes(id)) return;
      if (shown === id) goTo(id);
      save({ layoutOrder: [...now.slice(0, at), id, ...now.slice(at)], activeLayoutId: stored });
    };
  };

  /** Only this window: the save that follows shows it. */
  const goTo = (id: string) => {
    here.current = id;
    if (uid) storeHere(uid, id);
  };

  const [fallback] = useState(() => standardSettings(kind));
  const isLoaded = uid !== null && loaded?.uid === uid;
  const settings = isLoaded ? loaded.settings : fallback;
  const status: SettingsStatus = isLoaded ? "ready" : failed ? "error" : "loading";
  const shown = shownIn(settings, isLoaded ? here.current : null);

  return {
    settings,
    /** "ready" is the only status the defaults are not standing in for. */
    status,
    activeLayoutId: shown,
    layout: layoutOf(settings, shown),
    layouts: layoutsOf(settings, shown),
    addLayout,
    removeLayout,
    saveFailed,
    layoutJustSaved,
    retry: () => setAttempt((n) => n + 1),
    changeLayout,
    /** Takes the modules whose buttons changed, and only those. */
    saveButtons: (changed: CopyConfig) => {
      if (Object.keys(changed).length > 0) save({ copyConfig: changed });
    },
    /** Here, and where the next window starts. */
    switchLayout: (id: string) => {
      goTo(id);
      save({ activeLayoutId: id });
    },
    renameLayout: (id: string, name: string) => save({ layoutNames: { [id]: name } }),
    saveChatOrder: (order: string[]) => save({ chatTemplateOrder: order }),
    /** Theme, name and the like; maps such as layoutNames are merged. */
    savePreferences: (changes: Partial<UserSettings>) => save(changes),
  };
}

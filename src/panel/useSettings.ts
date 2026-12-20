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

import { useCallback, useEffect, useRef, useState } from "react";
import type { CopyConfig, ModuleLayout, UserSettings } from "../types";
import type { Backend, Layout, Platform } from "./ports";
import { standardSettings } from "./standard";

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
export function layoutsOf(settings: UserSettings): Layout[] {
  const active = activeIdOf(settings);
  const listed =
    settings.layoutOrder?.filter((id) => settings.savedLayouts[id]) ??
    Object.keys(settings.savedLayouts).filter((id) => id === active || ownName(settings, id));
  const ids = listed.includes(active) ? listed : [...listed, active];
  return ids.map((id) => ({ id, name: ownName(settings, id) || STANDARD_LAYOUT }));
}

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
    if (!uid) {
      setLoaded(null);
      return;
    }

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
        const stored: UserSettings = { ...standardSettings(kind), ...FROM_BEFORE, ...data };
        setFailed(false);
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
    const id = activeIdOf(current);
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
    save({
      savedLayouts: { [id]: layoutOf(standardSettings(kind), FALLBACK_LAYOUT_ID) },
      layoutNames: { [id]: name.trim() },
      layoutOrder: [...layoutsOf(current).map((l) => l.id), id],
      activeLayoutId: id,
    });
  };

  /**
   * Only takes it off the list, so that the way back is to put it on again.
   * The last one left cannot be removed, and then there is nothing to undo.
   */
  const removeLayout = (id: string): (() => void) | null => {
    const current = latest.current;
    const before = current ? layoutsOf(current).map((l) => l.id) : [];
    const at = before.indexOf(id);
    if (!current || at < 0 || before.length < 2) return null;
    const left = before.filter((other) => other !== id);
    const active = activeIdOf(current);
    save({ layoutOrder: left, activeLayoutId: active === id ? left[Math.max(0, at - 1)] : active });
    return () => {
      const now = latest.current && layoutsOf(latest.current).map((l) => l.id);
      if (now && !now.includes(id)) save({ layoutOrder: [...now.slice(0, at), id, ...now.slice(at)], activeLayoutId: active });
    };
  };

  const [fallback] = useState(() => standardSettings(kind));
  const isLoaded = uid !== null && loaded?.uid === uid;
  const settings = isLoaded ? loaded.settings : fallback;
  const status: SettingsStatus = isLoaded ? "ready" : failed ? "error" : "loading";

  return {
    settings,
    /** "ready" is the only status the defaults are not standing in for. */
    status,
    activeLayoutId: activeIdOf(settings),
    layout: layoutOf(settings, activeIdOf(settings)),
    layouts: layoutsOf(settings),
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
    switchLayout: (id: string) => save({ activeLayoutId: id }),
    renameLayout: (id: string, name: string) => save({ layoutNames: { [id]: name } }),
    saveChatOrder: (order: string[]) => save({ chatTemplateOrder: order }),
    /** Theme, name and the like; maps such as layoutNames are merged. */
    savePreferences: (changes: Partial<UserSettings>) => save(changes),
  };
}

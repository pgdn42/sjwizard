// The agent's buttons and layouts: one Firestore doc, shown live and saved in
// pieces.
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
import { defaultUserSettings } from "../data/defaultUserSettings";
import {
  createUserSettings,
  onUserSettingsUpdate,
  updateUserSettings,
} from "../services/firestoreService";
import type { CopyConfig, ModuleLayout, UserSettings } from "../types";

/** Long enough to gather a burst of changes, short enough to beat a closing panel. */
export const LAYOUT_SAVE_DELAY_MS = 600;

export type SettingsStatus = "loading" | "ready" | "error";

type Layouts = Record<string, ModuleLayout[]>;

const FALLBACK_LAYOUT_ID = "1";
const activeIdOf = (settings: UserSettings) => settings.activeLayoutId || FALLBACK_LAYOUT_ID;
const layoutOf = (settings: UserSettings, id: string): ModuleLayout[] =>
  settings.savedLayouts[id] ?? defaultUserSettings.savedLayouts[FALLBACK_LAYOUT_ID];

export function useUserSettings(uid: string | null) {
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
      await updateUserSettings(owner, patch);
      setSaveFailed(false);
      return true;
    } catch (error) {
      console.error("SJ Wizard: could not save the settings.", error);
      setSaveFailed(true);
      return false;
    }
  }, []);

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

    const unsubscribe = onUserSettingsUpdate(
      uid,
      (data) => {
        if (!data) {
          // The server says there is no doc: a new user. Storing the defaults
          // brings this listener straight back with them.
          createUserSettings(uid, defaultUserSettings).catch((error) => {
            console.error("SJ Wizard: could not create the settings.", error);
            setFailed(true);
          });
          return;
        }
        const stored = { ...defaultUserSettings, ...data } as UserSettings;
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
  }, [uid, attempt, show, flushLayouts]);

  /** Shows the change at once and stores just that. Does nothing before the first read. */
  const save = (changes: Partial<UserSettings>) => {
    const current = latest.current;
    if (!uid || !current) return;
    const next = { ...current, ...changes };
    // Maps are stored key by key, so they are shown that way too.
    if (changes.copyConfig) next.copyConfig = { ...current.copyConfig, ...changes.copyConfig };
    if (changes.layoutNames) next.layoutNames = { ...current.layoutNames, ...changes.layoutNames };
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

  const isLoaded = uid !== null && loaded?.uid === uid;
  const settings = isLoaded ? loaded.settings : defaultUserSettings;
  const status: SettingsStatus = isLoaded ? "ready" : failed ? "error" : "loading";

  return {
    settings,
    /** "ready" is the only status the defaults are not standing in for. */
    status,
    activeLayoutId: activeIdOf(settings),
    layout: layoutOf(settings, activeIdOf(settings)),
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
  };
}

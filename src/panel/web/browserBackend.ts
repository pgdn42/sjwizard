// Everything in this browser and nowhere else: the web page, and the extension
// when it is used without an account.

import { canStore, createStore, type Store } from "../localStore";
import type { ListModuleId } from "../fields";
import type { Backend, Platform } from "../ports";
import { standardSettings, standardTemplates } from "../standard";
import {
  BROWSER_SESSION,
  mergeSettings,
  newId,
  settingsPatch,
  templateFields,
  templatesIn,
  withEntry,
  withoutEntry,
  withoutUndefined,
} from "../stored";

/** `kind` decides which standard buttons and templates the browser starts with. */
export function createBrowserBackend(kind: Platform["kind"], store: Store = createStore("")): Backend {
  /**
   * The list as stored. Storing the standard templates is what ends the first
   * use: from then on an empty list is one that somebody has emptied.
   */
  const entriesOf = (list: ListModuleId): unknown[] => {
    const stored = store[list].read();
    if (stored) return stored;
    const entries = standardTemplates(list, BROWSER_SESSION.uid).map((template) => ({
      id: newId(),
      ...templateFields(list, template),
    }));
    store[list].keep(entries);
    return entries;
  };

  return {
    watchSession(onSession) {
      let stopped = false;
      queueMicrotask(() => {
        if (!stopped) onSession(BROWSER_SESSION);
      });
      return () => {
        stopped = true;
      };
    },

    watchSettings: (_uid, onSettings) =>
      store.settings.watch(() => {
        // "None yet" is answered by storing some, which must not be asked for
        // where nothing can be stored: the panel would never get past it.
        if (!store.settings.read() && !canStore()) store.settings.keep({ ...standardSettings(kind) });
        onSettings(store.settings.read());
      }),
    async createSettings(_uid, settings) {
      // Two windows can both have been told that there are none.
      if (!store.settings.read()) store.settings.write(withoutUndefined({ ...settings }));
    },
    async saveSettings(_uid, patch) {
      store.settings.write(mergeSettings(store.settings.read() ?? {}, settingsPatch(patch)));
    },

    watchTemplates: (list, _uid, onTemplates) =>
      store[list].watch(() => onTemplates(templatesIn(entriesOf(list)))),
    async addTemplate(list, template) {
      const id = newId();
      store[list].write(withEntry(entriesOf(list), id, templateFields(list, template)));
      return id;
    },
    async updateTemplate(list, id, template) {
      store[list].write(withEntry(entriesOf(list), id, templateFields(list, template)));
    },
    async removeTemplate(list, id) {
      store[list].write(withoutEntry(entriesOf(list), id));
    },
  };
}

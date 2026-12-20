// One account's content in this browser, with the changes the account does not
// have yet. Everything the panel does goes here first; accountSync.ts carries
// it to and from the account.

import { createCell, createStore } from "../localStore";
import type { ListModuleId } from "../fields";
import { templatesIn, type Plain } from "../stored";
import {
  basesOf,
  entriesWith,
  isOutbox,
  queue,
  rebase,
  settingsWith,
  stamp,
  startsAccount,
  type Change,
  type Content,
  type Edit,
} from "./outbox";

export type AccountCopy = ReturnType<typeof createAccountCopy>;

export function createAccountCopy(uid: string) {
  const store = createStore(`account:${uid}:`);
  const outbox = createCell<Change[]>(`account:${uid}:outbox`, isOutbox);
  const waiting = () => outbox.read() ?? [];

  /**
   * A part that has not arrived yet is left that way. The edit alone would look
   * like a whole list with one template in it; it is put in when the list comes.
   */
  const show = (edit: Edit) => {
    if (edit.type === "settings") {
      const settings = store.settings.read();
      if (settings) store.settings.write(settingsWith(settings, [edit]));
    } else {
      const entries = store[edit.list].read();
      if (entries) store[edit.list].write(entriesWith(edit.list, entries, [edit]));
    }
  };

  return {
    uid,
    store,
    waiting,
    watchWaiting: outbox.watch,

    /** The settings are written last, so that a copy cut short counts as none. */
    exists: () => store.settings.read() !== null,
    content(): Content | null {
      const settings = store.settings.read();
      return (
        settings && {
          settings,
          chat: templatesIn(store.chat.read() ?? []),
          templates: templatesIn(store.templates.read() ?? []),
        }
      );
    },

    /** Throws when it could not be stored, and then neither place has changed. */
    save(edit: Edit) {
      const before = waiting();
      const base = edit.type === "settings" ? basesOf(edit.patch, store.settings.read()) : {};
      const change = stamp(Object.keys(base).length > 0 ? ({ ...edit, base } as Edit) : edit);
      // The outbox first: a change that shows but is never sent would be undone
      // by the next word from the account, long after it was said to be saved.
      outbox.write(queue(before, change));
      try {
        show(edit);
      } catch (error) {
        outbox.write(before);
        throw error;
      }
    },

    confirmed(changeId: string) {
      outbox.write(waiting().filter((change) => change.id !== changeId));
    },

    // What the account says replaces the copy, except where a change made here
    // is still waiting to be told.
    receiveSettings(settings: Plain) {
      const before = waiting();
      const now = rebase(before, settings);
      if (now.some((change, i) => change !== before[i])) outbox.keep(now);
      store.settings.keep(settingsWith(settings, waiting()));
    },
    receiveTemplates(list: ListModuleId, templates: unknown[]) {
      store[list].keep(entriesWith(list, templates, waiting()));
    },

    /** The account turned out to have settings, so nothing here may start it over. */
    dropStart() {
      const left = waiting().filter((change) => !startsAccount(change));
      if (left.length < waiting().length) outbox.keep(left);
    },
    /** The account turned out to have none although there is a copy of them here. */
    queueStart() {
      const settings = store.settings.read();
      if (!settings || waiting().some(startsAccount)) return;
      outbox.keep(queue(waiting(), stamp({ type: "settings", patch: settings, starts: true })));
    },

    /** The first copy of an account, with the edits that meeting it led to. */
    begin(account: Omit<Content, "settings">, settings: Plain, edits: Edit[]) {
      outbox.keep(edits.reduce<Change[]>((all, edit) => queue(all, stamp(edit)), waiting()));
      store.chat.keep(entriesWith("chat", account.chat, waiting()));
      store.templates.keep(entriesWith("templates", account.templates, waiting()));
      store.settings.keep(settingsWith(settings, waiting()));
    },
  };
}

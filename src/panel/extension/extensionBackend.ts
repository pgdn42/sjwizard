// The extension's storage. The panel always works on content in this browser:
// the browser's own, or the copy of an account, which is kept in step with the
// account while signed in (accountSync.ts) and simply carries on when not.

import { createElement } from "react";
import { createCell, createStore } from "../localStore";
import type { ListModuleId } from "../fields";
import type { Backend, Session, SignInProps, StorageMode, StorageState, TemplateDraft } from "../ports";
import { standardSettings, standardTemplates } from "../standard";
import { BROWSER_SESSION, idOf, newId, settingsPatch, templateFields, templatesIn } from "../stored";
import { createBrowserBackend } from "../web/browserBackend";
import { createAccountCopy, type AccountCopy } from "./accountCopy";
import { startSync, type Account, type Sync } from "./accountSync";
import { decideSession, firstMeeting, forBrowser, isRemembered, type Content, type Remembered } from "./outbox";
import { SignIn } from "./SignIn";

type Stop = () => void;

/** How long the first reading of an account may take before the panel says so. */
export const FIRST_READ_LIMIT_MS = 15_000;

export function createExtensionBackend(account: Account): Backend {
  const browserStore = createStore("browser:");
  const browser = createBrowserBackend("extension", browserStore);
  const remembered = createCell<Remembered>("storage", isRemembered);
  const copies = new Map<string, AccountCopy>();

  /** Undefined until it is known who is signed in. Nothing is decided before that. */
  let user: Session | null | undefined;
  let session: Session | undefined;
  let sync: Sync | null = null;
  let stopWaiting: Stop = () => {};
  let lastState = "";

  const sessionWatchers = new Set<(session: Session) => void>();
  const stateWatchers = new Set<(state: StorageState) => void>();
  /** Panels still without any content to show, to be told if none is coming. */
  const unserved = new Set<{ uid: string; fail: (error: Error) => void }>();

  const isBrowser = (uid: string) => uid === BROWSER_SESSION.uid;
  const copyOf = (uid: string): AccountCopy => {
    const copy = copies.get(uid) ?? createAccountCopy(uid);
    copies.set(uid, copy);
    return copy;
  };
  const storeOf = (uid: string) => (isBrowser(uid) ? browserStore : copyOf(uid).store);

  const browserContent = (): Content | null => {
    const settings = browserStore.settings.read();
    return (
      settings && {
        settings,
        chat: templatesIn(browserStore.chat.read() ?? []),
        templates: templatesIn(browserStore.templates.read() ?? []),
      }
    );
  };

  const state = (): StorageState => {
    if (!session || isBrowser(session.uid)) {
      const email = user?.email ?? remembered.read()?.account?.email ?? null;
      return { mode: "browser", email, signedIn: Boolean(user), waiting: 0 };
    }
    return {
      mode: "account",
      email: session.email,
      signedIn: user?.uid === session.uid,
      waiting: copyOf(session.uid).waiting().length,
    };
  };
  const tellState = () => {
    const now = state();
    if (JSON.stringify(now) === lastState) return;
    lastState = JSON.stringify(now);
    for (const tell of [...stateWatchers]) tell(now);
  };

  const syncWith = (uid: string | null) => {
    if ((sync?.uid ?? null) === uid) return;
    sync?.stop();
    sync =
      uid === null
        ? null
        : startSync({
            copy: copyOf(uid),
            account,
            meet: (found) =>
              firstMeeting(uid, found, browserContent(), {
                settings: { ...standardSettings("extension") },
                chat: standardTemplates("chat", uid),
                templates: standardTemplates("templates", uid),
              }),
            onUnreadable: (error) => {
              for (const panel of [...unserved]) if (panel.uid === uid) panel.fail(error);
            },
          });
  };

  /** Brings everything in line with who is signed in and what was chosen. */
  const settle = () => {
    if (user === undefined) return;
    const before = session;
    session = decideSession(remembered.read(), user);
    const signedIn = user?.uid === session.uid;
    if (signedIn) remembered.keep({ mode: "account", account: session });
    syncWith(signedIn ? session.uid : null);

    if (before?.uid !== session.uid) {
      stopWaiting();
      stopWaiting = isBrowser(session.uid) ? () => {} : copyOf(session.uid).watchWaiting(tellState);
    }
    if (before?.uid !== session.uid || before.email !== session.email) {
      for (const tell of [...sessionWatchers]) tell(session);
    }
    tellState();
  };

  const choose = async (mode: StorageMode) => {
    if (mode === "account") {
      if (!user) throw new Error("Nobody is signed in.");
      remembered.write({ mode, account: user });
    } else {
      const copied = session && !isBrowser(session.uid) ? copyOf(session.uid).content() : null;
      if (session && copied && !browserStore.settings.read()) {
        const content = forBrowser(session.uid, copied);
        browserStore.chat.write(content.chat);
        browserStore.templates.write(content.templates);
        // Last, because the settings are what says that the browser is in use.
        browserStore.settings.write(content.settings);
      }
      remembered.write({ ...remembered.read(), mode });
    }
    settle();
  };

  // One backend per page, so these last as long as the page does.
  remembered.watch(settle);
  account.watchUser((next) => {
    const before = user;
    user = next;
    // Somebody who signs in while the panel is open has asked for the account.
    // Somebody who was signed in all along has not, if they chose the browser.
    const signedInNow = before !== undefined && next !== null && next.uid !== before?.uid;
    if (signedInNow && remembered.read()?.mode === "browser") {
      remembered.keep({ mode: "account", account: next });
    }
    settle();
  });

  /** Tells a new watcher what is already known, and afterwards what changes. */
  const join = <T>(watchers: Set<(value: T) => void>, tell: (value: T) => void, current: () => T | undefined): Stop => {
    let told = false;
    const watcher = (value: T) => {
      told = true;
      tell(value);
    };
    watchers.add(watcher);
    queueMicrotask(() => {
      const value = current();
      if (value !== undefined && !told && watchers.has(watcher)) tell(value);
    });
    return () => {
      watchers.delete(watcher);
    };
  };

  // A template belongs to the place that has it, and a new one to its owner.
  // Never simply to the place in use: a call made just before a switch arrives
  // just after it. An owner never seen here comes from a file, not from a switch.
  const placeOf = (list: ListModuleId, id: string | null, ownerId?: string): string => {
    if (!session) throw new Error("It is not known yet where templates are kept.");
    const uids = [...new Set([session.uid, BROWSER_SESSION.uid, ...copies.keys()])];
    const holder = id === null ? undefined : uids.find((uid) => storeOf(uid)[list].read()?.some((e) => idOf(e) === id));
    return holder ?? uids.find((uid) => uid === ownerId) ?? session.uid;
  };
  const fieldsFor = (uid: string, list: ListModuleId, template: TemplateDraft) =>
    templateFields(list, { ...template, ownerId: template.ownerId || uid });

  return {
    watchSession: (onSession) => join(sessionWatchers, onSession, () => session),
    signOut: () => account.signOut(),
    SignIn: ({ isNew, onDone, onCancel }: SignInProps) =>
      createElement(SignIn, {
        isNew,
        onCancel,
        onDone: () => {
          // Already signed in when the form was sent: nothing else will say so.
          if (user) void choose("account").catch((error) => console.warn("SJ Wizard:", error));
          onDone();
        },
      }),
    storage: { watch: (onState) => join(stateWatchers, onState, () => (session ? state() : undefined)), choose },

    watchSettings(uid, onSettings, onError) {
      if (isBrowser(uid)) return browser.watchSettings(uid, onSettings, onError);
      const { settings } = copyOf(uid).store;
      const panel = {
        uid,
        fail: (error: Error) => {
          if (unserved.has(panel) && !settings.read()) onError(error);
        },
      };
      unserved.add(panel);
      const stop = settings.watch(() => {
        const stored = settings.read();
        if (stored) onSettings(stored);
      });
      // Covers the window that waits for another one's sync, too.
      const timer = setTimeout(() => panel.fail(new Error("The account did not answer.")), FIRST_READ_LIMIT_MS);
      if (sync?.uid === uid) sync.retry();
      else queueMicrotask(() => panel.fail(new Error("Signed out, with no copy of the account here.")));
      return () => {
        unserved.delete(panel);
        clearTimeout(timer);
        stop();
      };
    },
    async createSettings(uid, settings) {
      if (isBrowser(uid)) return browser.createSettings(uid, settings);
      // Never asked for: the panel is not told that an account has no settings.
      // The sync starts a new account, once the server has said that it is one.
      if (!copyOf(uid).exists()) throw new Error("The account has not been read yet.");
    },
    async saveSettings(uid, patch) {
      if (isBrowser(uid)) return browser.saveSettings(uid, patch);
      const changes = settingsPatch(patch);
      if (Object.keys(changes).length > 0) copyOf(uid).save({ type: "settings", patch: changes });
    },

    watchTemplates(list, uid, onTemplates) {
      if (isBrowser(uid)) return browser.watchTemplates(list, uid, onTemplates);
      const cell = copyOf(uid).store[list];
      return cell.watch(() => {
        const entries = cell.read();
        if (entries) onTemplates(templatesIn(entries));
      });
    },
    async addTemplate(list, template) {
      const uid = placeOf(list, null, template.ownerId);
      const owned = { ...template, ownerId: uid };
      if (isBrowser(uid)) return browser.addTemplate(list, owned);
      const templateId = newId();
      copyOf(uid).save({ type: "set", list, templateId, fields: templateFields(list, owned), isNew: true });
      return templateId;
    },
    async updateTemplate(list, id, template) {
      const uid = placeOf(list, id, template.ownerId);
      if (isBrowser(uid)) return browser.updateTemplate(list, id, { ...template, ownerId: template.ownerId || uid });
      copyOf(uid).save({ type: "set", list, templateId: id, fields: fieldsFor(uid, list, template) });
    },
    async removeTemplate(list, id) {
      const uid = placeOf(list, id);
      if (isBrowser(uid)) return browser.removeTemplate(list, id);
      copyOf(uid).save({ type: "remove", list, templateId: id });
    },
  };
}

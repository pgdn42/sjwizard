// Keeps an account and its copy in this browser in step, while signed in.
//
// The rule this file exists to keep: nothing is sent to the account before its
// own settings have been read from the server, by this very run of the sync.
// Writing on a guess about what the account held has emptied it before.

import { LIST_MODULES, type ListModuleId } from "../fields";
import type { PanelTemplate, Session } from "../ports";
import { templatesIn, type Plain } from "../stored";
import type { AccountCopy } from "./accountCopy";
import { entriesWith, startsAccount, targetOf, type Change, type Content, type Edit } from "./outbox";

type Stop = () => void;

/** What was refused may have been so for the moment only, such as a lost connection. */
const TRY_AGAIN_MS = 60_000;

/** The account on the server. Only what the server itself has said is reported. */
export interface Account {
  /** First once it is known who is signed in, then at every change. */
  watchUser(onUser: (user: Session | null) => void): Stop;
  signOut(): Promise<void>;
  /** Null is certain: the account has no settings. Not knowing is an error. */
  watchSettings(uid: string, onSettings: (settings: Plain | null) => void, onError: (error: Error) => void): Stop;
  watchTemplates(
    list: ListModuleId,
    uid: string,
    onTemplates: (templates: PanelTemplate[]) => void,
    onError: (error: Error) => void
  ): Stop;
  /** Resolves once the server has the change, and rejects only if it refuses it. */
  send(uid: string, change: Change): Promise<void>;
}

interface Parts {
  copy: AccountCopy;
  account: Account;
  /** What the first copy is made of, and what the account lacks of it. */
  meet(found: Omit<Content, "settings"> & { settings: Plain | null }): { settings: Plain; edits: Edit[] };
  /** The account could not be read, and there is no copy to show instead. */
  onUnreadable(error: Error): void;
}

export interface Sync {
  uid: string;
  /** Listens again if the account stopped answering. */
  retry(): void;
  stop(): void;
}

export function startSync({ copy, account, meet, onUnreadable }: Parts): Sync {
  const { uid } = copy;
  const stopping = new AbortController();
  const { signal } = stopping;
  const stopped = new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));

  /** What the server has said in this run. Undefined is not knowing. */
  const server: { settings?: Plain | null } & Partial<Record<ListModuleId, PanelTemplate[]>> = {};
  let listeners: Stop[] = [];
  let leading = false;
  let lost = false;
  let sending = false;
  let again = false;
  let later: ReturnType<typeof setTimeout> | undefined;

  /**
   * An account without settings takes its start and nothing else of them. A lone
   * change would make a document with one thing in it, which the next reading
   * would take for all there is.
   */
  const fits = (change: Change) =>
    change.type !== "settings" || startsAccount(change) === (server.settings === null);

  const sendAll = async () => {
    if (!leading || signal.aborted || server.settings === undefined || !copy.exists()) return;
    if (sending) {
      again = true;
      return;
    }
    sending = true;
    clearTimeout(later);
    // What the server refuses stays in the outbox, and only what is about
    // the same thing has to wait behind it.
    let refused = new Set<string>();
    do {
      again = false;
      refused = new Set<string>();
      for (;;) {
        const change = copy.waiting().find((c) => fits(c) && !refused.has(targetOf(c)));
        if (!change || signal.aborted) break;
        // Offline this can take for good. After a sign-out nothing waits for it,
        // but if it is confirmed even then, it counts.
        await account
          .send(uid, change)
          .catch((error: unknown) => {
            // Removing what is already gone can be refused, and is done.
            const gone =
              change.type === "remove" && server[change.list]?.every((t) => t.id !== change.templateId);
            if (!gone) throw error;
          })
          .then(() => copy.confirmed(change.id))
          .catch((error: unknown) => {
            refused.add(targetOf(change));
            if (!signal.aborted) console.warn("SJ Wizard: the account did not take a change. It is kept here.", error);
          });
      }
    } while (again && !signal.aborted);
    sending = false;
    if (refused.size > 0 && !signal.aborted) later = setTimeout(() => void sendAll(), TRY_AGAIN_MS);
  };

  const arrived = (part: "settings" | ListModuleId) => {
    if (signal.aborted) return;
    if (server.settings) copy.dropStart();
    if (!copy.exists()) {
      const { settings, chat, templates } = server;
      if (settings === undefined || !chat || !templates) return;
      const found = {
        settings,
        chat: templatesIn(entriesWith("chat", chat, copy.waiting())),
        templates: templatesIn(entriesWith("templates", templates, copy.waiting())),
      };
      const { settings: start, edits } = meet(found);
      copy.begin(found, start, edits);
    } else if (part !== "settings") {
      copy.receiveTemplates(part, server[part] ?? []);
    } else if (server.settings) {
      copy.receiveSettings(server.settings);
    } else {
      copy.queueStart();
    }
    void sendAll();
  };

  const hush = () => {
    listeners.forEach((stop) => stop());
    listeners = [];
  };
  const listen = () => {
    hush();
    lost = false;
    const onError = (error: Error) => {
      if (signal.aborted) return;
      lost = true;
      console.warn("SJ Wizard: the account could not be read.", error);
      if (!copy.exists()) onUnreadable(error);
    };
    listeners = [
      account.watchSettings(
        uid,
        (settings) => {
          server.settings = settings;
          arrived("settings");
        },
        onError
      ),
      ...LIST_MODULES.map((list) =>
        account.watchTemplates(
          list,
          uid,
          (templates) => {
            server[list] = templates;
            arrived(list);
          },
          onError
        )
      ),
      // Also tells of changes made in other windows.
      copy.watchWaiting(() => void sendAll()),
    ];
  };
  const retry = () => {
    if (leading && lost) listen();
    void sendAll();
  };
  window.addEventListener("online", retry, { signal });

  // One window at a time, for as long as it is open. Two would each replace the
  // copy with what they had heard, and one of them can be a moment behind.
  const lead = async () => {
    if (signal.aborted) return;
    leading = true;
    listen();
    await stopped;
  };
  const locks = navigator.locks as LockManager | undefined;
  if (locks) {
    locks.request(`sjwizard:sync:${uid}`, { signal }, lead).catch((error: unknown) => {
      if (!signal.aborted) console.error("SJ Wizard: the sync did not start.", error);
    });
  } else {
    void lead();
  }

  return {
    uid,
    retry,
    stop() {
      stopping.abort();
      clearTimeout(later);
      hush();
    },
  };
}

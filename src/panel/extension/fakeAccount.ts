// For the tests: a Firestore that several browser windows share, and the windows.
//
// jsdom has one window and no Web Locks. Here a "window" is one extension
// backend with its own connection, all on the same localStorage, told of each
// other's writes by storage events the way a browser would. Closing one takes
// its listeners and its locks away, like a closed page.

import { vi } from "vitest";
import type { ListModuleId } from "../fields";
import type { Backend, PanelTemplate, Session, StorageState } from "../ports";
import { readTemplate, type Plain } from "../stored";
import type { Account } from "./accountSync";
import { createExtensionBackend } from "./extensionBackend";
import { entriesWith, landing, settingsWith, type Change } from "./outbox";

type Action = () => void;

/** Like a timeout of 0, which on Windows is fifteen times as long. */
const soon = (action: Action) => void setImmediate(action);

/** Lets everything that can happen happen. */
export async function settle(rounds = 8) {
  for (let i = 0; i < rounds; i++) await new Promise<void>((resolve) => soon(resolve));
}

export class FakeServer {
  settings = new Map<string, Plain>();
  lists: Record<ListModuleId, Plain[]> = { chat: [], templates: [] };
  /** Every write the server has taken, in order. */
  taken: { uid: string; change: Change }[] = [];
  listeners = new Set<Action>();

  changed() {
    for (const tell of [...this.listeners]) tell();
  }
  take(uid: string, change: Change) {
    if (change.type === "settings") {
      // As the transaction does: decided on what is there when it lands.
      const stored = this.settings.get(uid) ?? null;
      const patch = landing(change, stored);
      if (!patch) return;
      this.settings.set(uid, settingsWith(stored ?? {}, [{ type: "settings", patch }]));
    } else {
      this.lists[change.list] = entriesWith(change.list, this.lists[change.list], [change]) as Plain[];
    }
    this.taken.push({ uid, change: structuredClone(change) });
    this.changed();
  }
  visible(list: ListModuleId, uid: string): PanelTemplate[] {
    return this.lists[list]
      .filter((t) => t.visibility === "public" || t.ownerId === uid)
      .map((t) => readTemplate(String(t.id), structuredClone(t)));
  }
}

/** One window's connection. */
export class FakeAccount implements Account {
  user: Session | null | undefined;
  /** "slow" never answers; "unreachable" says so, as Firestore does offline. */
  reads: "answer" | "slow" | "unreachable" = "answer";
  /** "pending" is an offline write. */
  writes: "take" | "pending" = "take";
  /** The server's rules. */
  refuses: (change: Change) => boolean = () => false;
  /** Everything handed to Firestore, whether or not it got anywhere. */
  sent: Change[] = [];
  closed = false;

  readonly server: FakeServer;
  readonly run: (action: Action) => void;
  private pending: Action[] = [];
  private onUser: (user: Session | null) => void = () => {};
  private readers = new Set<Action>();

  constructor(server: FakeServer, run: (action: Action) => void) {
    this.server = server;
    this.run = run;
  }

  watchUser(onUser: (user: Session | null) => void) {
    this.onUser = onUser;
    return () => {};
  }
  /** Firebase says who is signed in. */
  says(user: Session | null) {
    this.user = user;
    this.run(() => this.onUser(user));
  }
  async signOut() {
    this.says(null);
  }

  private read(answer: Action, onUnreachable: Action) {
    const tell = () => {
      soon(() => {
        if (this.closed || !this.readers.has(tell) || this.reads === "slow") return;
        this.run(this.reads === "answer" ? answer : onUnreachable);
      });
    };
    this.readers.add(tell);
    this.server.listeners.add(tell);
    tell();
    return () => {
      this.readers.delete(tell);
      this.server.listeners.delete(tell);
    };
  }
  watchSettings(uid: string, onSettings: (settings: Plain | null) => void, onError: (error: Error) => void) {
    return this.read(
      () => onSettings(structuredClone(this.server.settings.get(uid) ?? null)),
      () => onError(new Error("unreachable"))
    );
  }
  watchTemplates(list: ListModuleId, uid: string, onTemplates: (templates: PanelTemplate[]) => void) {
    // For a list, being offline is passed over in silence.
    return this.read(
      () => onTemplates(this.server.visible(list, uid)),
      () => {}
    );
  }
  /** The connection is back: everybody is told, and what was pending goes. */
  connect() {
    this.reads = "answer";
    this.writes = "take";
    for (const tell of [...this.readers]) tell();
    for (const go of this.pending.splice(0)) go();
  }

  send(uid: string, change: Change) {
    this.sent.push(structuredClone(change));
    return new Promise<void>((resolve, reject) => {
      const go = () => {
        if (this.closed) return;
        if (this.user?.uid !== uid || this.refuses(change)) {
          reject(new Error("permission-denied"));
          return;
        }
        this.server.take(uid, change);
        resolve();
      };
      if (this.writes === "pending") this.pending.push(go);
      else soon(go);
    });
  }
}

// --- windows -----------------------------------------------------------------------

/** The window whose code is running, so that closing it can clean up after it. */
let active = 0;
let opened = 0;
const listeners: { owner: number; type: string; listener: EventListener }[] = [];
const held = new Map<string, { owner: number; release: Action }>();
const queued: { name: string; owner: number; signal: AbortSignal; work: () => Promise<unknown> }[] = [];

function inWindow<T>(id: number, action: () => T): T {
  const before = active;
  active = id;
  try {
    return action();
  } finally {
    active = before;
  }
}

function grantNext(name: string) {
  if (held.has(name)) return;
  const index = queued.findIndex((q) => q.name === name && !q.signal.aborted);
  if (index < 0) return;
  const [{ owner, work }] = queued.splice(index, 1);
  const mine = { owner, release: () => {} };
  mine.release = () => {
    if (held.get(name) !== mine) return;
    held.delete(name);
    grantNext(name);
  };
  held.set(name, mine);
  inWindow(owner, () => void work().then(mine.release));
}
const fakeLocks = {
  request(name: string, { signal }: { signal: AbortSignal }, work: () => Promise<unknown>) {
    queued.push({ name, owner: active, signal, work });
    queueMicrotask(() => grantNext(name));
    return new Promise(() => {});
  },
};

/** Which writes there is no room for in localStorage. */
export const room = { isFull: (() => false) as (key: string, value: string) => boolean };

/** Call before each test; returns what to call after it. */
export function useFakeBrowser({ locks = true } = {}): Action {
  window.localStorage.clear();
  room.isFull = () => false;
  const add = window.addEventListener;
  vi.spyOn(window, "addEventListener").mockImplementation(
    (type: string, listener: unknown, options?: boolean | AddEventListenerOptions) => {
      listeners.push({ owner: active, type, listener: listener as EventListener });
      add.call(window, type, listener as EventListener, options);
    }
  );
  const { setItem, removeItem } = Storage.prototype;
  const tell = (key: string) => queueMicrotask(() => window.dispatchEvent(new StorageEvent("storage", { key })));
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
    if (room.isFull(key, value)) throw new DOMException("full", "QuotaExceededError");
    setItem.call(this, key, value);
    tell(key);
  });
  vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (this: Storage, key) {
    removeItem.call(this, key);
    tell(key);
  });
  Object.defineProperty(navigator, "locks", { configurable: true, value: locks ? fakeLocks : undefined });
  return () => {
    for (const { type, listener } of listeners.splice(0)) window.removeEventListener(type, listener);
    held.clear();
    queued.length = 0;
    vi.restoreAllMocks();
    window.localStorage.clear();
  };
}

/** What a panel in that window has been given, kept up to date. */
export interface Shown {
  sessions: string[];
  session: Session | null;
  state: StorageState | null;
  settings: Plain | null;
  chat: PanelTemplate[] | null;
  templates: PanelTemplate[] | null;
  errors: Error[];
}

export interface FakeWindow {
  backend: Backend;
  account: FakeAccount;
  shown: Shown;
  close(): void;
}

/** What the panel stores for somebody who has no settings. */
const NEW_USER = { copyConfig: {}, savedLayouts: {}, activeLayoutId: "1", userName: "", welcomed: false };

/** Opens a window with a panel in it. `user` undefined: Firebase has not answered yet. */
export function openWindow(
  server: FakeServer,
  user?: Session | null,
  setUp: (account: FakeAccount) => void = () => {}
): FakeWindow {
  const id = ++opened;
  const account: FakeAccount = new FakeAccount(server, (action) => {
    if (!account.closed) inWindow(id, action);
  });
  setUp(account);
  return inWindow(id, () => {
    const backend = createExtensionBackend(account);
    const shown: Shown = {
      sessions: [],
      session: null,
      state: null,
      settings: null,
      chat: null,
      templates: null,
      errors: [],
    };
    let stops: Action[] = [];
    const follow = (uid: string) => [
      backend.watchSettings(
        uid,
        (settings) => {
          // As useSettings does.
          if (settings) shown.settings = structuredClone(settings as Plain);
          else void backend.createSettings(uid, NEW_USER);
        },
        (error) => shown.errors.push(error)
      ),
      backend.watchTemplates("chat", uid, (chat) => (shown.chat = chat)),
      backend.watchTemplates("templates", uid, (templates) => (shown.templates = templates)),
    ];
    backend.watchSession((session) => {
      stops.forEach((stop) => stop());
      Object.assign(shown, { session, settings: null, chat: null, templates: null });
      shown.sessions.push(session?.uid ?? "nobody");
      stops = session ? inWindow(id, () => follow(session.uid)) : [];
    });
    backend.storage!.watch((state) => (shown.state = state));
    if (user !== undefined) account.says(user);

    return {
      backend,
      account,
      shown,
      close() {
        account.closed = true;
        stops.forEach((stop) => stop());
        for (const { type, listener } of listeners.filter((l) => l.owner === id)) {
          window.removeEventListener(type, listener);
        }
        queued.splice(0, queued.length, ...queued.filter((q) => q.owner !== id));
        for (const lock of [...held.values()]) if (lock.owner === id) lock.release();
      },
    };
  });
}

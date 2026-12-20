// Changes made here that the account does not have yet, and the decisions
// around them. Pure: what is stored and what is sent happens elsewhere.
//
// Each change can be sent more than once without harm, because a page can close
// between Firestore's answer and our crossing it off.

import { LIST_MODULES, type ListModuleId } from "../fields";
import type { PanelTemplate, Session, StorageMode, TemplateDraft } from "../ports";
import {
  BROWSER_SESSION,
  idOf,
  isMap,
  mergeSettings,
  newId,
  templateFields,
  withEntry,
  withoutEntry,
  type Plain,
} from "../stored";

export interface SettingsChange {
  type: "settings";
  patch: Plain;
  /**
   * The button lists in the patch as they were before it, by list. A list is
   * stored whole, so this is what tells a button removed here from one added on
   * another computer in the meantime.
   */
  base?: Plain;
  /**
   * The settings a new account starts with. Sent only while the server says the
   * account has none, or it would overwrite what another computer has saved.
   */
  starts?: true;
}
export interface TemplateSet {
  type: "set";
  list: ListModuleId;
  templateId: string;
  fields: Plain;
  isNew?: true;
}
export interface TemplateRemoval {
  type: "remove";
  list: ListModuleId;
  templateId: string;
}
export type Edit = SettingsChange | TemplateSet | TemplateRemoval;
/** An edit on its way to the account. */
export type Change = Edit & { id: string; at: string };

export const isOutbox = (value: unknown): value is Change[] =>
  Array.isArray(value) &&
  value.every((c) => isMap(c) && typeof c.id === "string" && ["settings", "set", "remove"].includes(c.type as string));

export const stamp = (edit: Edit): Change => ({ ...edit, id: newId(), at: new Date().toISOString() });

/** What a change is about. Changes about different things do not depend on each other. */
export const targetOf = (change: Edit): string =>
  change.type === "settings" ? "settings" : `${change.list}/${change.templateId}`;

export const startsAccount = (change: Edit): boolean => change.type === "settings" && change.starts === true;

/**
 * The outbox with one more change. An earlier change to the same thing is taken
 * up into the new one, so that a month signed out is not a month of changes. The
 * result has the new id: the earlier one may be on its way right now, and
 * crossing that off must not cross off what came after it.
 */
export function queue(outbox: Change[], change: Change): Change[] {
  // First, or a change sent before it would be undone by the older values in it.
  if (startsAccount(change)) return [change, ...outbox.filter((c) => !startsAccount(c))];

  const before = outbox.find((c) => targetOf(c) === targetOf(change) && !startsAccount(c));
  const rest = outbox.filter((c) => c !== before);
  if (before?.type === "settings" && change.type === "settings") {
    const base = { ...change.base, ...before.base };
    return [
      ...rest,
      {
        ...change,
        patch: mergeSettings(before.patch, change.patch),
        ...(Object.keys(base).length > 0 && { base }),
      },
    ];
  }
  if (before?.type === "set" && change.type === "set") {
    const isNew = before.isNew || change.isNew;
    return [...rest, { ...change, fields: { ...before.fields, ...change.fields }, ...(isNew && { isNew }) }];
  }
  return [...rest, change];
}

// --- two computers, one list of buttons ---------------------------------------------

const buttonLists = (settings: Plain): Plain => (isMap(settings.copyConfig) ? settings.copyConfig : {});
const listIn = (lists: Plain, name: string): unknown[] => (Array.isArray(lists[name]) ? lists[name] : []);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What a settings patch is about to replace, for `base`. */
export const basesOf = (patch: Plain, settings: Plain | null): Plain =>
  Object.fromEntries(Object.keys(buttonLists(patch)).map((name) => [name, listIn(buttonLists(settings ?? {}), name)]));

/**
 * Both sides' changes to a list, told apart by what it was before. What was done
 * to a button here wins; everything else is as the account has it now.
 */
function mergeButtons(base: unknown[], mine: unknown[], theirs: unknown[]): unknown[] {
  const find = (list: unknown[], button: unknown) => list.find((b) => idOf(b) !== "" && idOf(b) === idOf(button));
  const kept = mine.flatMap((button) => {
    const before = find(base, button);
    if (before === undefined || !same(button, before)) return [button];
    const now = find(theirs, button);
    return now === undefined ? [] : [now];
  });
  const added = theirs.filter((button) => !find(base, button) && !find(mine, button));
  return [...kept, ...added];
}

/**
 * The outbox against what the account says now. Without this, a button made
 * here while signed out would take away every one made elsewhere since.
 */
export function rebase(outbox: Change[], account: Plain): Change[] {
  return outbox.map((change) => {
    if (change.type !== "settings" || !change.base) return change;
    const { base } = change;
    const [mine, theirs] = [buttonLists(change.patch), buttonLists(account)];
    const moved = Object.keys(base).filter((name) => name in theirs && !same(theirs[name], base[name]));
    if (moved.length === 0) return change;

    const merged = Object.fromEntries(
      moved.map((name) => [name, mergeButtons(listIn(base, name), listIn(mine, name), listIn(theirs, name))])
    );
    const next = {
      ...change,
      patch: { ...change.patch, copyConfig: { ...mine, ...merged } },
      base: { ...base, ...Object.fromEntries(moved.map((name) => [name, theirs[name]])) },
    };
    // Another id when there is something new to send: the old one may be on its
    // way, and its arrival must not cross this off.
    return moved.every((name) => same(merged[name], mine[name])) ? next : { ...next, id: newId() };
  });
}

/**
 * What a settings change writes, given what the account holds at that very
 * moment, or null for nothing. Asked inside the transaction that writes it, so
 * that neither rule can be broken by somebody else's save in between: a start
 * never overwrites an account, and a list never takes away another's buttons.
 */
export function landing(change: SettingsChange & { id: string; at: string }, stored: Plain | null): Plain | null {
  if (startsAccount(change)) return stored ? null : change.patch;
  // A document with one thing in it would be taken for all there is.
  if (!stored) throw new Error("The account has no settings to change.");
  const [now] = rebase([change], stored) as SettingsChange[];
  return now.patch;
}

export const settingsWith = (settings: Plain, changes: Edit[]): Plain =>
  changes.reduce((all, c) => (c.type === "settings" ? mergeSettings(all, c.patch) : all), settings);

export const entriesWith = (list: ListModuleId, entries: unknown[], changes: Edit[]): unknown[] =>
  changes.reduce((all, c) => {
    if (c.type === "settings" || c.list !== list) return all;
    return c.type === "set" ? withEntry(all, c.templateId, c.fields) : withoutEntry(all, c.templateId);
  }, entries);

// --- whose content the panel shows ------------------------------------------------

/** Kept in the browser. The account stays here when signed out of it. */
export interface Remembered {
  mode: StorageMode;
  account?: Session;
}

export const isRemembered = (value: unknown): value is Remembered =>
  isMap(value) &&
  (value.mode === "browser" || value.mode === "account") &&
  (value.account === undefined || (isMap(value.account) && typeof value.account.uid === "string"));

/**
 * Always somebody. An account that has been in use stays in use when signed out:
 * an empty browser storage instead would look like everything had vanished.
 */
export function decideSession(remembered: Remembered | null, user: Session | null): Session {
  if (remembered?.mode === "browser") return BROWSER_SESSION;
  return user ?? remembered?.account ?? BROWSER_SESSION;
}

// --- moving content between the browser and an account ------------------------------

export interface Content<T = PanelTemplate> {
  settings: Plain;
  chat: T[];
  templates: T[];
}

const textsOf = ({ labelSE, contentSE, labelEN, contentEN }: TemplateDraft) =>
  JSON.stringify([labelSE, contentSE, labelEN, contentEN].map((text) => text.trim()));

/** Templates get new ids when they move, so that an id belongs to one place only. */
const withOrder = (settings: Plain, ids: Map<string, string>): Plain =>
  Array.isArray(settings.chatTemplateOrder)
    ? { ...settings, chatTemplateOrder: settings.chatTemplateOrder.map((id: string) => ids.get(id) ?? id) }
    : settings;

/**
 * The first time an account is used in this browser. An account with settings
 * keeps them, and gets the templates made here that it lacks. A new account
 * starts with everything the browser has, or with the standard content.
 */
export function firstMeeting(
  uid: string,
  account: Omit<Content, "settings"> & { settings: Plain | null },
  browser: Content | null,
  standard: Content<TemplateDraft>
): { settings: Plain; edits: Edit[] } {
  const isNew = account.settings === null;
  const ids = new Map<string, string>();
  const edits: Edit[] = [];

  for (const list of LIST_MODULES) {
    const there = new Map(account[list].map((t) => [textsOf(t), t.id]));
    const standardTexts = new Set(standard[list].map(textsOf));
    const here: (TemplateDraft & { id?: string })[] = browser
      ? browser[list].filter((t) => t.ownerId === BROWSER_SESSION.uid && (isNew || !standardTexts.has(textsOf(t))))
      : isNew
        ? standard[list]
        : [];
    for (const template of here) {
      let templateId = there.get(textsOf(template));
      if (!templateId) {
        templateId = newId();
        there.set(textsOf(template), templateId);
        // Private: showing it to everybody is for the user to decide, not for a sign-in.
        const fields = templateFields(list, { ...template, ownerId: uid, visibility: "private" });
        edits.push({ type: "set", list, templateId, fields, isNew: true });
      }
      if (template.id) ids.set(template.id, templateId);
    }
  }

  if (account.settings) return { settings: account.settings, edits };
  const settings = withOrder((browser ?? standard).settings, ids);
  return { settings, edits: [{ type: "settings", patch: settings, starts: true }, ...edits] };
}

/** An account's content as the browser's own. Templates made by others stay theirs. */
export function forBrowser(uid: string, content: Content): Content {
  const ids = new Map<string, string>();
  const move = (template: PanelTemplate): PanelTemplate => {
    const id = newId();
    ids.set(template.id, id);
    return { ...template, id, ownerId: template.ownerId === uid ? BROWSER_SESSION.uid : template.ownerId };
  };
  const [chat, templates] = [content.chat.map(move), content.templates.map(move)];
  return { settings: withOrder(content.settings, ids), chat, templates };
}

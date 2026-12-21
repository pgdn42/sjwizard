// What both backends do to data on its way in and out of storage, kept in one
// place so that the account and the browser cannot come to treat the same
// settings and templates differently.

import type { ModuleLayout, UserSettings } from "../types";
import type { ListModuleId } from "./fields";
import type { PanelTemplate, Session, TemplateDraft } from "./ports";

export type Plain = Record<string, unknown>;

/** Who content belongs to when it is nobody's account. No Firebase uid looks like this. */
export const BROWSER_SESSION: Session = { uid: "local", email: null };

export const isMap = (value: unknown): value is Plain =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A copy with no undefined in it at any depth: Firestore refuses a whole write over one. */
export function withoutUndefined<T>(value: T): T {
  if (Array.isArray(value)) return value.filter((v) => v !== undefined).map(withoutUndefined) as T;
  if (!isMap(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .map(([key, v]) => [key, withoutUndefined(v)])
  ) as T;
}

/**
 * A settings change as it goes to storage. Empty maps are left out: Firestore's
 * merge takes one literally and empties the stored map, so `{ copyConfig: {} }`
 * would remove every button instead of changing none.
 */
export function settingsPatch(patch: Partial<UserSettings>): Plain {
  const prune = (map: Plain): Plain =>
    Object.fromEntries(
      Object.entries(map)
        .map(([key, value]) => [key, isMap(value) ? prune(value) : value] as const)
        .filter(([, value]) => !(isMap(value) && Object.keys(value).length === 0))
    );
  return prune(withoutUndefined(patch as Plain));
}

/** What Firestore's `setDoc(..., { merge: true })` leaves: maps key by key, the rest replaced. */
export function mergeSettings(stored: Plain, patch: Plain): Plain {
  const out = { ...stored };
  for (const [key, value] of Object.entries(patch)) {
    const before = out[key];
    out[key] = isMap(value) && isMap(before) ? mergeSettings(before, value) : value;
  }
  return out;
}

const isText = (value: unknown): value is string => typeof value === "string";

/** The entries of a map that are what they should be; `read` answers undefined for the others. */
const mapWith = <T>(value: unknown, read: (value: unknown) => T | undefined): Record<string, T> | undefined =>
  isMap(value)
    ? (Object.fromEntries(
        Object.entries(value)
          .map(([key, v]) => [key, read(v)] as const)
          .filter(([, v]) => v !== undefined)
      ) as Record<string, T>)
    : undefined;
const listWith = <T>(value: unknown, is: (value: unknown) => value is T): T[] | undefined =>
  Array.isArray(value) ? value.filter(is) : undefined;
const isModule = (value: unknown): value is ModuleLayout => isMap(value) && isText(value.id);

/**
 * Stored settings without the parts that are not what they should be, which the
 * standard ones then stand in for. The panel would break on them, and leave
 * somebody without the rest too. What is stored is not touched.
 */
export function soundSettings(raw: Partial<UserSettings>): Partial<UserSettings> {
  const layouts = mapWith(raw.savedLayouts, (modules) => listWith(modules, isModule));
  const sound = {
    copyConfig: mapWith(raw.copyConfig, (buttons) => listWith(buttons, isMap)),
    savedLayouts: layouts && Object.keys(layouts).length > 0 ? layouts : undefined,
    layoutNames: mapWith(raw.layoutNames, (name) => (isText(name) ? name : undefined)),
    layoutOrder: listWith(raw.layoutOrder, isText),
    chatTemplateOrder: listWith(raw.chatTemplateOrder, isText),
    activeLayoutId: isText(raw.activeLayoutId) ? raw.activeLayoutId : undefined,
    userName: isText(raw.userName) ? raw.userName : undefined,
    theme: isText(raw.theme) ? raw.theme : undefined,
  };
  const { welcomed, guideSeen } = raw;
  return Object.fromEntries(
    Object.entries({ welcomed, guideSeen, ...sound }).filter(([, value]) => value !== undefined)
  ) as Partial<UserSettings>;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const strings = (value: unknown[]): string[] => value.filter((v): v is string => typeof v === "string");

/**
 * A stored template, whatever age it is. Before there were two languages a
 * template was one `label` and one `content`, which are the Swedish ones now.
 */
export function readTemplate(id: string, raw: Plain): PanelTemplate {
  return {
    id,
    ownerId: text(raw.ownerId),
    visibility: raw.visibility === "public" ? "public" : "private",
    labelSE: text(raw.labelSE) || text(raw.label),
    contentSE: text(raw.contentSE) || text(raw.content),
    labelEN: text(raw.labelEN),
    contentEN: text(raw.contentEN),
    ...(Array.isArray(raw.triggersSE) && { triggersSE: strings(raw.triggersSE) }),
    ...(Array.isArray(raw.triggersEN) && { triggersEN: strings(raw.triggersEN) }),
    ...(typeof raw.completeWhole === "boolean" && { completeWhole: raw.completeWhole }),
  };
}

/**
 * The fields a template is stored with, named one by one: an edit may hand over
 * the whole template it opened, id included, and the id is where a template
 * lives, not something it says about itself.
 */
export function templateFields(kind: ListModuleId, template: TemplateDraft): Plain {
  const { ownerId, visibility, labelSE, contentSE, labelEN, contentEN } = template;
  const { triggersSE, triggersEN, completeWhole } = template;
  return withoutUndefined({
    ownerId,
    visibility,
    labelSE,
    contentSE,
    labelEN,
    contentEN,
    ...(kind === "chat" && { triggersSE, triggersEN, completeWhole }),
  });
}

// Template ids are made here and not by Firestore, so that one made offline keeps
// its id when it reaches the account. Same shape as Firestore's own. Not
// crypto.randomUUID, which is missing on pages served without https.
const ID_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
export const newId = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => ID_LETTERS[b % ID_LETTERS.length]).join("");

// A template list as it is stored. Entries that cannot be read are skipped when
// showing the list and otherwise left as they are.
export const idOf = (entry: unknown): string =>
  isMap(entry) && typeof entry.id === "string" ? entry.id : "";
export const templatesIn = (entries: unknown[]): PanelTemplate[] =>
  entries.flatMap((entry) => (isMap(entry) && idOf(entry) ? [readTemplate(idOf(entry), entry)] : []));
export const withEntry = (entries: unknown[], id: string, fields: Plain): unknown[] =>
  entries.some((entry) => idOf(entry) === id)
    ? entries.map((entry) => (isMap(entry) && idOf(entry) === id ? { ...entry, ...fields } : entry))
    : [...entries, { id, ...fields }];
export const withoutEntry = (entries: unknown[], id: string): unknown[] =>
  entries.filter((entry) => idOf(entry) !== id);

/** Buttons have always taken addresses typed without https:// in front. */
export const toAddress = (url: string): string =>
  /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`;

// The backup file: what it holds, how a file from somewhere else is checked,
// and what loading it changes. The same file works in the extension and on the
// web page.

import type { CopyConfig, CustomButton, ModuleLayout, ModuleSpan, UserSettings } from "../types";
import { ALL_MODULES, LIST_MODULES, isCaseModule, type ListModuleId, type ModuleId } from "./fields";
import {
  THEMES,
  type Backend,
  type Layout,
  type PanelTemplate,
  type SettingsPatch,
  type TemplateDraft,
  type ThemeId,
} from "./ports";
import { layoutsOf } from "./useSettings";

/** A template without its id, its owner or who may see it. */
export type BackupTemplate = Omit<TemplateDraft, "ownerId" | "visibility">;

export interface Backup {
  userName: string;
  theme: ThemeId | null;
  layoutNames: Record<string, string>;
  savedLayouts: Record<string, ModuleLayout[]>;
  /** Absent in files from when there were always three layouts. */
  layoutOrder?: string[];
  /** The chat templates below stand in an order of the user's own, not the alphabetical one. */
  ownChatOrder?: boolean;
  copyConfig: CopyConfig;
  templates: Record<ListModuleId, BackupTemplate[]>;
}

export type ReadResult = { ok: true; backup: Backup } | { ok: false; error: string };

const APP = "sjwizard";
const VERSION = 1;

/** Far above what anybody has, far below what would hang the panel. */
const MAX_FILE = 10_000_000;
const MAX_NAME = 2_000;
const MAX_TEXT = 100_000;
const MAX_ITEMS = 5_000;
const MAX_HEIGHT = 10_000;

export const isTooBig = (bytes: number) => bytes > MAX_FILE;
export const TOO_BIG = "Filen är för stor.";
export const UNREADABLE = "Filen går inte att läsa.";

const MAX_LAYOUTS = 200;
const isLayoutId = (id: string) => /^[a-z0-9][\w-]{0,63}$/i.test(id);
const BUTTON_LISTS = ALL_MODULES.flatMap((id) => (isCaseModule(id) ? [id, `${id}_sub`] : [id]));
const SPANS: ModuleSpan[] = ["full", "1/2", "1/3", "2/3"];
const themeId = (value: unknown): ThemeId | null => THEMES.find((t) => t.id === value)?.id ?? null;

export const backupFileName = (day = new Date()) => `sjwizard-${day.toLocaleDateString("sv-SE")}.json`;

// --- writing ----------------------------------------------------------------------

// Stored documents can be older than any of these properties, whatever the types say.
const word = (value: unknown, fallback = "") => (typeof value === "string" ? value : fallback);

const cleanButton = (b: CustomButton): CustomButton => ({
  id: word(b.id),
  label: word(b.label),
  icon: word(b.icon, "CopyIcon"),
  type: b.type === "link" ? "link" : "copy",
  displayType: b.displayType === "text" ? "text" : "icon",
  template: word(b.template),
  ...(typeof b.showMain === "boolean" && { showMain: b.showMain }),
  ...(typeof b.showSub === "boolean" && { showSub: b.showSub }),
});

const cleanTemplate = (t: PanelTemplate): BackupTemplate => ({
  labelSE: word(t.labelSE),
  contentSE: word(t.contentSE),
  labelEN: word(t.labelEN),
  contentEN: word(t.contentEN),
  ...(Array.isArray(t.triggersSE) && { triggersSE: t.triggersSE.map((code) => word(code)) }),
  ...(Array.isArray(t.triggersEN) && { triggersEN: t.triggersEN.map((code) => word(code)) }),
  ...(typeof t.completeWhole === "boolean" && { completeWhole: t.completeWhole }),
});

const cleanLayout = ({ id, isCollapsed, span, bodyHeight }: ModuleLayout): ModuleLayout => ({
  id,
  isCollapsed: isCollapsed === true,
  ...(span && { span }),
  ...(Number.isFinite(bodyHeight) && { bodyHeight }),
});

export function createBackup(settings: UserSettings, templates: Record<ListModuleId, PanelTemplate[]>): string {
  const backup: Backup = {
    userName: word(settings.userName),
    theme: themeId(settings.theme),
    layoutNames: Object.fromEntries(Object.entries(settings.layoutNames ?? {}).map(([id, name]) => [id, word(name)])),
    savedLayouts: Object.fromEntries(
      Object.entries(settings.savedLayouts ?? {}).map(([id, modules]) => [id, modules.map(cleanLayout)])
    ),
    ...(settings.layoutOrder && { layoutOrder: settings.layoutOrder }),
    ...(settings.chatTemplateOrder?.length && { ownChatOrder: true }),
    copyConfig: Object.fromEntries(
      Object.entries(settings.copyConfig ?? {}).map(([list, buttons]) => [list, (buttons ?? []).map(cleanButton)])
    ),
    templates: { chat: templates.chat.map(cleanTemplate), templates: templates.templates.map(cleanTemplate) },
  };
  return JSON.stringify({ app: APP, version: VERSION, ...backup }, null, 2);
}

// --- reading ----------------------------------------------------------------------

class Broken extends Error {}
type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
function object(value: unknown): Json {
  if (!isObject(value)) throw new Broken();
  return value;
}
function list(value: unknown): unknown[] {
  if (!Array.isArray(value) || value.length > MAX_ITEMS) throw new Broken();
  return value;
}
function text(value: unknown, max: number): string {
  if (typeof value !== "string" || value.length > max) throw new Broken();
  return value;
}
function boolean(value: unknown): boolean {
  if (typeof value !== "boolean") throw new Broken();
  return value;
}
function height(value: unknown): number {
  if (typeof value !== "number" || !(value >= 0 && value <= MAX_HEIGHT)) throw new Broken();
  return value;
}
function oneOf<T extends string>(value: unknown, options: readonly T[]): T {
  const found = options.find((o) => o === value);
  if (!found) throw new Broken();
  return found;
}
/** What may be left out stays left out; what is there has to be right. */
const optional = <K extends string, T>(key: K, value: unknown, read: (value: unknown) => T) =>
  (value === undefined ? {} : { [key]: read(value) }) as { [P in K]?: T };

/** A link that runs code instead of opening a page. Browsers skip blanks in the scheme. */
const runsCode = (link: string) =>
  /^(javascript|data|vbscript|blob|file):/i.test([...link].filter((c) => c > " ").join(""));

function readButton(value: unknown): CustomButton {
  const b = object(value);
  const type = oneOf(b.type, ["copy", "link"]);
  const template = text(b.template, MAX_TEXT);
  if (type === "link" && runsCode(template)) throw new Broken();
  return {
    id: text(b.id, MAX_NAME),
    label: text(b.label, MAX_NAME),
    icon: text(b.icon, MAX_NAME),
    type,
    displayType: oneOf(b.displayType, ["icon", "text"]),
    template,
    ...optional("showMain", b.showMain, boolean),
    ...optional("showSub", b.showSub, boolean),
  };
}

const readTriggers = (value: unknown) => list(value).map((code) => text(code, MAX_NAME));
function readTemplate(value: unknown): BackupTemplate {
  const t = object(value);
  return {
    labelSE: text(t.labelSE, MAX_NAME),
    contentSE: text(t.contentSE, MAX_TEXT),
    labelEN: text(t.labelEN, MAX_NAME),
    contentEN: text(t.contentEN, MAX_TEXT),
    ...optional("triggersSE", t.triggersSE, readTriggers),
    ...optional("triggersEN", t.triggersEN, readTriggers),
    ...optional("completeWhole", t.completeWhole, boolean),
  };
}

const readLayout = (value: unknown): ModuleLayout[] =>
  list(value)
    .map(object)
    .filter((m) => (ALL_MODULES as unknown[]).includes(m.id))
    .map((m) => ({
      id: m.id as ModuleId,
      ...optional("isCollapsed", m.isCollapsed, boolean),
      ...optional("span", m.span, (span) => oneOf(span, SPANS)),
      ...optional("bodyHeight", m.bodyHeight, height),
    }));

/** Only the keys the panel could have written: a file can hold anything, `__proto__` included. */
function pick<T>(value: unknown, known: (key: string) => boolean, read: (value: unknown) => T): Record<string, T> {
  const keys = Object.keys(object(value ?? {})).filter(known);
  return Object.fromEntries(keys.map((key) => [key, read((value as Json)[key])]));
}

function pickLayouts<T>(value: unknown, read: (value: unknown) => T): Record<string, T> {
  const layouts = pick(value, isLayoutId, read);
  if (Object.keys(layouts).length > MAX_LAYOUTS) throw new Broken();
  return layouts;
}
const readOrder = (value: unknown) => list(value).map((id) => text(id, MAX_NAME)).filter(isLayoutId);

export function readBackup(file: string): ReadResult {
  const fail = (error: string): ReadResult => ({ ok: false, error });
  if (isTooBig(file.length)) return fail(TOO_BIG);

  let raw: unknown;
  try {
    raw = JSON.parse(file);
  } catch {
    return fail(UNREADABLE);
  }
  if (!isObject(raw) || raw.app !== APP) return fail("Filen är ingen säkerhetskopia från SJ Wizard.");
  if (typeof raw.version === "number" && raw.version > VERSION) {
    return fail("Filen kommer från en nyare version av SJ Wizard.");
  }

  try {
    if (raw.version !== VERSION) throw new Broken();
    const templates = object(raw.templates ?? {});
    return {
      ok: true,
      backup: {
        userName: text(raw.userName ?? "", MAX_NAME),
        // A theme that no longer exists is no reason to refuse the rest.
        theme: themeId(raw.theme),
        layoutNames: pickLayouts(raw.layoutNames, (name) => text(name, MAX_NAME)),
        savedLayouts: pickLayouts(raw.savedLayouts, readLayout),
        ...optional("layoutOrder", raw.layoutOrder, readOrder),
        ...optional("ownChatOrder", raw.ownChatOrder, boolean),
        copyConfig: pick(raw.copyConfig, (key) => BUTTON_LISTS.includes(key), (buttons) => list(buttons).map(readButton)),
        templates: {
          chat: list(templates.chat ?? []).map(readTemplate),
          templates: list(templates.templates ?? []).map(readTemplate),
        },
      },
    };
  } catch (error) {
    if (error instanceof Broken) return fail("Filen är skadad och går inte att läsa in.");
    throw error;
  }
}

// --- loading ----------------------------------------------------------------------

export interface RestorePlan {
  patch: SettingsPatch;
  templates: Record<ListModuleId, BackupTemplate[]>;
  /** The chat templates in their new order: an id, or for one being added its place in `templates.chat`. */
  chatOrder?: (string | number)[];
  /** What will happen, a sentence for each thing. Empty when the file has nothing new. */
  lines: string[];
}

const textsOf = (t: BackupTemplate) =>
  JSON.stringify([t.labelSE, t.contentSE, t.labelEN, t.contentEN].map((s) => word(s).trim()));

function missingFrom(existing: PanelTemplate[], wanted: BackupTemplate[]): BackupTemplate[] {
  const seen = new Set(existing.map(textsOf));
  return wanted.filter((t) => {
    const key = textsOf(t);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The lists that differ. One the file lacks is emptied here, since a save merges list by list. */
function buttonChanges(current: CopyConfig, wanted: CopyConfig): CopyConfig {
  const changes: CopyConfig = {};
  // A file without a single button is no reason to delete somebody's own.
  if (!Object.values(wanted).some((buttons) => buttons?.length)) return changes;
  for (const id of BUTTON_LISTS) {
    const next = (wanted[id] ?? []).map(cleanButton);
    if (JSON.stringify((current[id] ?? []).map(cleanButton)) !== JSON.stringify(next)) changes[id] = next;
  }
  return changes;
}

const isKnown = ({ id }: ModuleLayout) => (ALL_MODULES as string[]).includes(id);

/**
 * The file's layouts instead of those there are. One that the file lacks is only
 * taken off the list, as when it is removed by hand.
 */
function layoutChanges(backup: Backup, settings: UserSettings): SettingsPatch {
  const saved = Object.keys(backup.savedLayouts);
  const isNamed = (id: string) => ![undefined, "", id].includes(backup.layoutNames[id]?.trim());
  // From when there were always three, only those with a name of their own were in use.
  const listed = backup.layoutOrder ?? saved.filter(isNamed);
  const order = [...new Set(listed)].filter((id) => saved.includes(id));
  if (order.length === 0) return {};

  const { savedLayouts, layoutNames } = backup;
  const wanted = layoutsOf({ ...settings, savedLayouts, layoutNames, layoutOrder: order, activeLayoutId: order[0] });
  const shown = (layouts: Layout[], from: Record<string, ModuleLayout[]>) =>
    JSON.stringify(layouts.map(({ id, name }) => [id, name, (from[id] ?? []).filter(isKnown).map(cleanLayout)]));
  if (shown(wanted, savedLayouts) === shown(layoutsOf(settings), settings.savedLayouts)) return {};

  // Modules that this version does not know are not in the file either, and stay.
  const unknown = (id: string) => (settings.savedLayouts[id] ?? []).filter((m) => !isKnown(m));
  return {
    savedLayouts: Object.fromEntries(order.map((id) => [id, [...savedLayouts[id], ...unknown(id)]])),
    layoutNames: Object.fromEntries(wanted.map(({ id, name }) => [id, name])),
    layoutOrder: order,
    ...(!order.includes(settings.activeLayoutId) && { activeLayoutId: order[0] }),
  };
}

/** The file's order first and what it does not have after that. Undefined when nothing moves. */
function chatOrder(backup: Backup, existing: PanelTemplate[], added: BackupTemplate[]): RestorePlan["chatOrder"] {
  if (!backup.ownChatOrder) return undefined;
  const places = new Map<string, string | number>(added.map((t, i) => [textsOf(t), i]));
  for (const t of existing) if (!places.has(textsOf(t))) places.set(textsOf(t), t.id);
  const inFile = new Set(backup.templates.chat.map((t) => places.get(textsOf(t))!));
  const order = [...inFile, ...existing.map((t) => t.id).filter((id) => !inFile.has(id))];
  return order.every((id, i) => id === existing[i]?.id) ? undefined : order;
}

export function planRestore(
  backup: Backup,
  settings: UserSettings,
  templates: Record<ListModuleId, PanelTemplate[]>
): RestorePlan {
  const patch: SettingsPatch = {};
  const lines: string[] = [];

  const added = {
    chat: missingFrom(templates.chat, backup.templates.chat),
    templates: missingFrom(templates.templates, backup.templates.templates),
  };
  const count = added.chat.length + added.templates.length;
  if (count > 0) lines.push(`${count} ${count === 1 ? "mall" : "mallar"} läggs till.`);

  const buttons = buttonChanges(settings.copyConfig, backup.copyConfig);
  if (Object.keys(buttons).length > 0) {
    patch.copyConfig = buttons;
    lines.push("Dina knappar byts ut mot dem i filen.");
  }

  const layouts = layoutChanges(backup, settings);
  if (layouts.layoutOrder) {
    Object.assign(patch, layouts);
    lines.push("Dina layouter byts ut mot dem i filen.");
  }

  const order = chatOrder(backup, templates.chat, added.chat);
  if (order) lines.push("Chattmallarna får samma ordning som i filen.");

  const userName = backup.userName.trim();
  if (userName && userName !== (settings.userName ?? "").trim()) {
    patch.userName = userName;
    lines.push(`Ditt namn ändras till ${userName}.`);
  }

  if (backup.theme && backup.theme !== settings.theme) {
    patch.theme = backup.theme;
    lines.push(`Temat ändras till ${THEMES.find((t) => t.id === backup.theme)?.label}.`);
  }

  return { patch, templates: added, ...(order && { chatOrder: order }), lines };
}

/**
 * Templates first: they can fail, and then nothing has been replaced and the
 * same file can be loaded again, since the ones that made it are skipped.
 */
export async function restoreBackup(
  plan: RestorePlan,
  uid: string,
  backend: Pick<Backend, "addTemplate">,
  onChange: (patch: SettingsPatch) => void
): Promise<void> {
  const chatIds: string[] = [];
  for (const kind of LIST_MODULES) {
    for (const template of plan.templates[kind]) {
      // Private even if it was public once: loading a file must not publish anything.
      const id = await backend.addTemplate(kind, { ...template, ownerId: uid, visibility: "private" });
      if (kind === "chat") chatIds.push(id);
    }
  }
  const patch = { ...plan.patch };
  // The ones added have their ids only now.
  if (plan.chatOrder) patch.chatTemplateOrder = plan.chatOrder.map((at) => (typeof at === "number" ? chatIds[at] : at));
  if (Object.keys(patch).length > 0) onChange(patch);
}

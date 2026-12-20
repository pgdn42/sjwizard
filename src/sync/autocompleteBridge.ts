// Panel -> content-script bridge for the CXone chat autocomplete.
//
// Chat templates live in Firestore and are only reachable from the side panel,
// so the panel mirrors them into chrome.storage.local where the content script
// can read them. This module owns both storage keys and is the only writer.
//
// The autocomplete types are imported TYPE-ONLY on purpose: the content script
// is bundled as a classic script, so nothing here may become a value import
// across that boundary.
import type { ChatTemplateData } from "../types";
import { hasFields } from "../panel/engine";
import type {
  ChatTemplateMirror,
  MirrorTemplate,
} from "../content/autocomplete/types";

/** Mirrored corpus: `ChatTemplateMirror`, in panel display order. */
const CHAT_TEMPLATES_KEY = "sjw:chatTemplates";

/** Autocomplete on/off flag. A missing key means enabled. */
const AUTOCOMPLETE_ENABLED_KEY = "sjw:autocompleteEnabled";

/**
 * The panel is also opened as a plain browser tab during development, where
 * the extension APIs are absent. Every export below degrades to a no-op (or
 * the documented default) instead of throwing.
 */
function localArea(): chrome.storage.LocalStorageArea | null {
  if (typeof chrome === "undefined") return null;
  return chrome?.storage?.local ?? null;
}

/**
 * Writes the chat-template corpus to storage. `sorted` must already be in
 * panel display order - the order carries ranking priority downstream.
 * Templates without an id are dropped. This is the canonical write: whatever a
 * single-template upsert left behind, the next one of these replaces.
 */
export async function mirrorChatTemplates(
  sorted: ChatTemplateData[]
): Promise<void> {
  const area = localArea();
  if (!area) return;

  const templates: MirrorTemplate[] = sorted
    .filter((t): t is ChatTemplateData & { id: string } => Boolean(t.id))
    .map(toMirrorTemplate);

  const payload: ChatTemplateMirror = {
    updatedAt: new Date().toISOString(),
    templates,
  };

  try {
    await area.set({ [CHAT_TEMPLATES_KEY]: payload });
  } catch (error) {
    console.warn("SJ Wizard: could not mirror chat templates.", error);
  }
}

/**
 * One Firestore doc as the mirror carries it. Text is passed through untrimmed;
 * the only normalization is coalescing a missing field to its empty value,
 * because legacy Firestore docs can lack labelEN/contentEN and the autocomplete
 * metadata, and chrome.storage would drop the undefined-valued keys, leaving a
 * payload that breaks the MirrorTemplate contract the content script relies on.
 *
 * Trigger text is passed through as-is - the modal saves it already cleaned and
 * the matcher normalizes again at index build - but anything that is not a
 * string is dropped, because it could never match a typed window anyway.
 *
 * A language whose text still holds an @field is mirrored without text, and the
 * matcher then has nothing to offer for it. The panel fills the fields in before
 * it mirrors, but the history page saves templates without a panel behind it,
 * and the autocomplete would type "@Namn" to a customer.
 *
 * Exported for its unit tests; the two writers in this module are its callers.
 */
export function toMirrorTemplate(
  t: ChatTemplateData & { id: string }
): MirrorTemplate {
  return {
    id: t.id,
    labelSE: t.labelSE ?? "",
    contentSE: finished(t.contentSE),
    labelEN: t.labelEN ?? "",
    contentEN: finished(t.contentEN),
    completeWhole: t.completeWhole ?? false,
    triggersSE: stringsOnly(t.triggersSE),
    triggersEN: stringsOnly(t.triggersEN),
  };
}

/**
 * Mirrors one saved template on its own, without waiting for the panel's full
 * re-mirror: a template can be saved from a surface the panel is not watching -
 * the history page promotes one with the panel closed - and the agent expects
 * the autocomplete to know it by the time they are back in the chat.
 *
 * Best-effort by contract, and never throws: Firestore is the source of truth,
 * so a storage problem here must not fail a save that has already landed.
 *
 * Templates without an id are dropped, the same as in the canonical write. The
 * type says there is always one, and callers who have just saved a doc do have
 * one - but an id is what the matcher keys a completion on and what the next
 * upsert finds an entry by, so an empty one would put an entry in the mirror
 * that no later write could ever reach again.
 */
export async function upsertTemplateInMirror(
  t: ChatTemplateData & { id: string }
): Promise<void> {
  if (!t.id) return;

  const area = localArea();
  if (!area) return;

  try {
    const stored = await area.get(CHAT_TEMPLATES_KEY);
    const payload = upsertIntoPayload(
      stored?.[CHAT_TEMPLATES_KEY],
      toMirrorTemplate(t)
    );
    await area.set({ [CHAT_TEMPLATES_KEY]: payload });
  } catch (error) {
    console.warn("SJ Wizard: could not mirror the saved chat template.", error);
  }
}

/**
 * The stored payload with one template written into it: over the entry that
 * carries the same id, in the place it already occupies, or appended at the end
 * - last is lowest ranking priority, which is the honest position for a
 * template whose place in the panel's order this write cannot know.
 *
 * Anything that is not a readable payload is replaced by a one-template mirror.
 * That is the correct state rather than merely a safe one: the panel has never
 * mirrored, so one template is more corpus than the content script had, and the
 * next panel open writes the canonical list over it.
 *
 * Every other entry is carried across untouched - not re-mapped, not filtered,
 * not even the unreadable ones, which are the reader's to skip and not this
 * write's to rewrite. Pure, and exported for its unit tests.
 */
export function upsertIntoPayload(
  payload: unknown,
  t: MirrorTemplate
): ChatTemplateMirror {
  const templates = [...storedTemplates(payload)];
  // The list comes out of storage, where a half-written entry can be anything
  // at all, so the lookup reads an id off it rather than trusting one.
  const index = templates.findIndex((entry) => entry?.id === t.id);

  if (index === -1) templates.push(t);
  else templates[index] = t;

  return { updatedAt: new Date().toISOString(), templates };
}

/** The template list inside a stored payload, or none when there is not one. */
function storedTemplates(payload: unknown): MirrorTemplate[] {
  if (!payload || typeof payload !== "object") return [];
  const candidate = payload as Partial<ChatTemplateMirror>;
  return Array.isArray(candidate.templates) ? candidate.templates : [];
}

const finished = (content: string | undefined): string =>
  content && !hasFields(content) ? content : "";

/** A trigger list off a Firestore doc: the strings in it, and nothing else. */
function stringsOnly(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string");
}

/** Reads the autocomplete flag. Missing key (or no storage) means enabled. */
export async function getAutocompleteEnabled(): Promise<boolean> {
  const area = localArea();
  if (!area) return true;

  try {
    const stored = await area.get(AUTOCOMPLETE_ENABLED_KEY);
    const value = stored?.[AUTOCOMPLETE_ENABLED_KEY];
    return typeof value === "boolean" ? value : true;
  } catch (error) {
    console.warn("SJ Wizard: could not read the autocomplete setting.", error);
    return true;
  }
}

/** Persists the autocomplete flag. */
export async function setAutocompleteEnabled(value: boolean): Promise<void> {
  const area = localArea();
  if (!area) return;

  try {
    await area.set({ [AUTOCOMPLETE_ENABLED_KEY]: value });
  } catch (error) {
    console.warn("SJ Wizard: could not save the autocomplete setting.", error);
  }
}

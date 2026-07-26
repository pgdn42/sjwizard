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
 * Templates without an id are dropped. Text is passed through untrimmed; the
 * only normalization is coalescing a missing field to "", because legacy
 * Firestore docs can lack labelEN/contentEN and chrome.storage would drop the
 * undefined-valued key, leaving a payload that breaks the MirrorTemplate
 * contract the content script relies on.
 */
export async function mirrorChatTemplates(
  sorted: ChatTemplateData[]
): Promise<void> {
  const area = localArea();
  if (!area) return;

  const templates: MirrorTemplate[] = sorted
    .filter((t): t is ChatTemplateData & { id: string } => Boolean(t.id))
    .map((t) => ({
      id: t.id,
      labelSE: t.labelSE ?? "",
      contentSE: t.contentSE ?? "",
      labelEN: t.labelEN ?? "",
      contentEN: t.contentEN ?? "",
      // The panel cannot set these yet; the fields are written all the same, so
      // the payload keeps its contract and the reader has nothing to default.
      completeWhole: false,
      triggersSE: [],
      triggersEN: [],
    }));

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

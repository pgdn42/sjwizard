// Where the content script gets its corpus and its on/off flag from.
//
// The panel is the only writer (src/sync/autocompleteBridge.ts); this module is
// the only reader. It is behind an interface so the controller can be driven by
// a fixed corpus too - that is what makes the localhost harness work with no
// extension installed at all.
//
// Everything chrome.* is guarded: this file is also evaluated as a plain page
// script, where the extension APIs simply do not exist.

import type { ChatTemplateMirror } from "./types";

/** Mirrored corpus: `ChatTemplateMirror`, in panel display order. */
const CHAT_TEMPLATES_KEY = "sjw:chatTemplates";

/** Autocomplete on/off flag. A missing key means enabled. */
const AUTOCOMPLETE_ENABLED_KEY = "sjw:autocompleteEnabled";

export interface CorpusProvider {
  /** The current corpus, or null when there is none to read. */
  getMirror(): Promise<ChatTemplateMirror | null>;
  /** Subscribes to corpus updates. Returns an unsubscribe function. */
  onMirrorChange(callback: (mirror: ChatTemplateMirror) => void): () => void;
  /** The current on/off flag. Missing means enabled. */
  getEnabled(): Promise<boolean>;
  /** Subscribes to flag changes. Returns an unsubscribe function. */
  onEnabledChange(callback: (enabled: boolean) => void): () => void;
  /**
   * False once the source can no longer deliver anything new, so whatever the
   * caller already holds is frozen and should be dropped. Called on hot paths
   * (every keydown), so it has to stay a property read, never a storage call.
   */
  isAlive(): boolean;
}

const noop = () => {};

function localArea(): chrome.storage.LocalStorageArea | null {
  if (typeof chrome === "undefined") return null;
  return chrome?.storage?.local ?? null;
}

function changeEvent(): chrome.storage.StorageChangedEvent | null {
  if (typeof chrome === "undefined") return null;
  return chrome?.storage?.onChanged ?? null;
}

/**
 * Shape check for whatever comes back out of storage. The panel guarantees the
 * contract, but a half-written or stale payload must not take the content
 * script down, so anything unexpected reads as "no corpus".
 *
 * The v2 metadata is defaulted rather than demanded: a payload written before
 * those fields existed stays fully readable, and a template is never dropped
 * over metadata - the worst a broken field can do is turn its own feature off.
 * Exported for its unit tests; `storageProvider` is its only caller.
 */
export function asMirror(value: unknown): ChatTemplateMirror | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<ChatTemplateMirror>;
  if (!Array.isArray(candidate.templates)) return null;
  return {
    updatedAt: typeof candidate.updatedAt === "string" ? candidate.updatedAt : "",
    templates: candidate.templates
      .filter(
        (template) =>
          !!template &&
          typeof template.id === "string" &&
          typeof template.contentSE === "string" &&
          typeof template.contentEN === "string"
      )
      .map((template) => ({
        ...template,
        completeWhole: template.completeWhole === true,
        triggersSE: stringsOnly(template.triggersSE),
        triggersEN: stringsOnly(template.triggersEN),
      })),
  };
}

/** A trigger list from storage: the strings in it, and nothing else. */
function stringsOnly(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string");
}

/**
 * True while this script still belongs to a running extension. When the
 * extension is reloaded or updated, a content script already in a tab is not
 * unloaded - it is orphaned: its DOM listeners keep firing, but storage calls
 * reject, onChanged stops dispatching, and `chrome.runtime.id` goes undefined.
 * That last one is the cheap, synchronous tell. Reading it can itself throw in
 * some orphaned states, which counts as dead too.
 */
function hasExtensionContext(): boolean {
  try {
    return typeof chrome !== "undefined" && !!chrome?.runtime?.id;
  } catch {
    return false;
  }
}

function subscribe(key: string, callback: (value: unknown) => void): () => void {
  const event = changeEvent();
  if (!event) return noop;
  const listener = (
    changes: { [name: string]: chrome.storage.StorageChange },
    areaName: string
  ) => {
    if (areaName !== "local") return;
    const change = changes[key];
    if (!change) return;
    callback(change.newValue);
  };
  event.addListener(listener);
  return () => event.removeListener(listener);
}

/** Reads the corpus the side panel mirrors into chrome.storage.local. */
export function storageProvider(): CorpusProvider {
  // Only a provider that started inside an extension can die. Evaluated as a
  // plain page script there was never a context to lose, and a page in Chrome
  // has a `chrome` global without a runtime id - that must not read as dead.
  const startedInExtension = hasExtensionContext();
  return {
    async getMirror() {
      const area = localArea();
      if (!area) return null;
      try {
        const stored = await area.get(CHAT_TEMPLATES_KEY);
        return asMirror(stored?.[CHAT_TEMPLATES_KEY]);
      } catch (error) {
        console.warn("SJ Wizard: could not read the chat templates.", error);
        return null;
      }
    },

    onMirrorChange(callback) {
      return subscribe(CHAT_TEMPLATES_KEY, (value) => {
        // A removed key is a state of its own - the corpus was cleared - and has
        // to be reported, or the content script keeps suggesting out of an index
        // that no longer exists. Only unreadable payloads are ignored.
        if (value === undefined) {
          callback({ updatedAt: "", templates: [] });
          return;
        }
        const mirror = asMirror(value);
        if (mirror) callback(mirror);
      });
    },

    async getEnabled() {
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
    },

    onEnabledChange(callback) {
      return subscribe(AUTOCOMPLETE_ENABLED_KEY, (value) => {
        callback(typeof value === "boolean" ? value : true);
      });
    },

    isAlive() {
      return !startedInExtension || hasExtensionContext();
    },
  };
}

/** A fixed corpus that never changes and is always enabled. */
export function staticProvider(mirror: ChatTemplateMirror): CorpusProvider {
  return {
    getMirror: async () => mirror,
    onMirrorChange: () => noop,
    getEnabled: async () => true,
    onEnabledChange: () => noop,
    isAlive: () => true,
  };
}

/**
 * Stand-in corpus for the localhost harness, so the ghost can be exercised
 * without the side panel (and without Firestore). Written the way the real
 * templates are: a Swedish body and its English counterpart per template.
 */
export const SAMPLE_MIRROR: ChatTemplateMirror = {
  updatedAt: "1970-01-01T00:00:00.000Z",
  templates: [
    {
      id: "sample-booking-number",
      labelSE: "Fråga efter bokningsnummer",
      contentSE:
        "Hej!\nKan du skicka ditt bokningsnummer så kikar jag på det?\nTack på förhand!",
      labelEN: "Ask for booking number",
      contentEN:
        "Hi, you are chatting with Daniel. Could I have your booking number, it usually starts with W and consists of 8 letters and numbers? Thank you.",
      completeWhole: false,
      // The trigger tier, live in the harness: typing the code alone offers the
      // whole template and accepting it swallows the code.
      triggersSE: ["bok"],
      triggersEN: ["book"],
    },
    {
      id: "sample-delay-compensation",
      labelSE: "Förseningsersättning",
      contentSE:
        "Tack för att du väntade!\nJag ser att tåget var försenat mer än 20 minuter, så du har rätt till ersättning.\nJag registrerar ärendet nu och du får svar inom 5-10 arbetsdagar.\nErsättningen betalas tillbaka till samma kort som användes vid köpet.",
      labelEN: "Delay compensation",
      contentEN:
        "Thank you for waiting!\nI can see that the train was delayed more than 20 minutes, so you are entitled to compensation.\nI am registering the case now and you will get an answer within 5-10 working days.\nThe refund goes back to the same card that was used for the purchase.",
      // Four sentences on four lines: the flag makes the first of them offer
      // all four, so one Tab writes the whole answer.
      completeWhole: true,
      triggersSE: [],
      triggersEN: [],
    },
    {
      id: "sample-extra-costs",
      labelSE: "Merkostnader och kvitto",
      contentSE:
        "Har du kvittot kvar?\nMerkostnader kan ersättas när du inte kunde ta dig hem på annat sätt.\nLadda upp kvittot i formuläret så tittar vi på det tillsammans med förseningsersättningen.",
      labelEN: "Extra costs and receipt",
      contentEN:
        "Do you still have the receipt?\nExtra costs can be refunded when there was no other way for you to get home.\nUpload the receipt in the form and we will look at it together with the delay compensation.",
      completeWhole: false,
      triggersSE: [],
      triggersEN: [],
    },
  ],
};

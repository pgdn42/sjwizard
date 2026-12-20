// What the panel can reach as an extension: popup windows, the Siebel page and
// the CXone chat.

import type { Platform } from "../ports";
import { toAddress } from "../stored";
import {
  getAutocompleteEnabled,
  mirrorChatTemplates,
  setAutocompleteEnabled,
} from "../../sync/autocompleteBridge";
import { applySiebel, type SiebelPayload } from "./siebelForms";

const CXONE_TABS = "*://*.nicecxone.com/*";

/** The answer of a tab's content script, or undefined when there was none. */
function ask(tabId: number, message: unknown): Promise<unknown> {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, message, (answer: unknown) => {
      // Reading lastError is what keeps Chrome from logging it as unchecked.
      resolve(chrome.runtime.lastError ? undefined : answer);
    });
  });
}

const tabs = (which: chrome.tabs.QueryInfo): Promise<chrome.tabs.Tab[]> =>
  new Promise((resolve) => chrome.tabs.query(which, (found) => resolve(found ?? [])));

async function insertIntoChat(text: string): Promise<boolean> {
  const found = await tabs({ url: CXONE_TABS });
  const tab = found.find((t) => t.active) ?? found[0];
  if (tab?.id === undefined) return false;
  const answer = await ask(tab.id, { type: "INSERT_CHAT_TEXT", payload: text });
  return (answer as { success?: unknown } | undefined)?.success === true;
}

async function setSiebelEnabled(on: boolean) {
  const [tab] = await tabs({ active: true, currentWindow: true });
  if (tab?.id !== undefined) await ask(tab.id, { type: "TOGGLE_EXTRACTION", payload: on });
}

// The page also opens as a plain tab during development, without these.
const inExtension = typeof chrome !== "undefined" && typeof chrome.runtime?.getManifest === "function";

export const chromePlatform: Platform = {
  kind: "extension",
  openLink(url) {
    window.open(toAddress(url), "", "width=1350,height=1000,screenX=0,screenY=500");
  },
  ...(inExtension && {
    openMap() {
      void chrome.windows.create({
        url: chrome.runtime.getURL("tågkarta.pdf"),
        type: "popup",
        width: 1350,
        height: 1000,
        left: 0,
        top: 500,
      });
    },
    openHistory() {
      void chrome.tabs.create({ url: chrome.runtime.getURL("history.html") });
    },
    insertIntoChat,
    siebel: {
      setEnabled: (on) => void setSiebelEnabled(on),
      listen(onForms) {
        const onMessage = (message: { type?: string; payload?: SiebelPayload } | null) => {
          if (message?.type !== "EXTRACTED_VALUES") return;
          const { payload } = message;
          onForms((forms) => applySiebel(forms, payload));
        };
        chrome.runtime.onMessage.addListener(onMessage);
        return () => chrome.runtime.onMessage.removeListener(onMessage);
      },
    },
    autocomplete: { get: getAutocompleteEnabled, set: setAutocompleteEnabled },
    mirrorChatTemplates: (templates) => void mirrorChatTemplates(templates),
    version: chrome.runtime.getManifest().version,
  } satisfies Partial<Platform>),
};

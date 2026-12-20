// Panel -> content-script bridge for the CXone composer: the Assistant module's
// "Grab draft", "Replace draft" and "Insert at cursor".
//
// The tab is found the way ChatModule's template insert finds it, and a read
// hands back the tab it came from. A replace goes to that tab and no other,
// because it is a replace of the draft that was read: finding the tab again
// could land it in a different window's CXone, where "expected" might even
// happen to match.
//
// The contract's message types are value-imported here, which is fine on this
// side of the boundary; the content script restates them.
import {
  READ_CHAT_TEXT,
  REPLACE_CHAT_TEXT,
  type ComposerBridge,
  type ComposerErrorReason,
  type ComposerSnapshot,
  type ReadChatTextRequest,
  type ReadChatTextResponse,
  type ReplaceChatTextRequest,
  type ReplaceChatTextResponse,
} from "../assist/types";

/** Every tab the cxone content script is on in production. */
const CXONE_TABS = "*://*.nicecxone.com/*";

/** What `read` and `replace` reject with. */
export class ComposerError extends Error {
  readonly reason: ComposerErrorReason;

  constructor(reason: ComposerErrorReason) {
    super(`Composer ${reason}`);
    this.name = "ComposerError";
    this.reason = reason;
  }
}

/**
 * The panel is also opened as a plain browser tab during development, where
 * the extension APIs are absent; there it behaves as if no CXone tab were open.
 */
function tabsApi(): typeof chrome.tabs | null {
  if (typeof chrome === "undefined") return null;
  return chrome?.tabs ?? null;
}

/** The CXone tab: the active one if there is one, else the first. */
function findCxoneTab(): Promise<number | null> {
  const tabs = tabsApi();
  if (!tabs) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      tabs.query({ url: CXONE_TABS }, (found) => {
        if (chrome.runtime?.lastError || !found) {
          resolve(null);
          return;
        }
        const tab = found.find((t) => t.active) || found[0];
        resolve(tab?.id ?? null);
      });
    } catch {
      resolve(null);
    }
  });
}

/**
 * One message to one tab. Resolves undefined when nothing answered - the tab
 * closed, the content script is not in it yet, or the extension was reloaded
 * under it - which every caller treats as "no-response".
 */
function send<T>(tabId: number, message: unknown): Promise<T | undefined> {
  const tabs = tabsApi();
  if (!tabs) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    try {
      tabs.sendMessage(tabId, message, (response: T | undefined) => {
        // Reading lastError is what keeps Chrome from logging it as unchecked.
        if (chrome.runtime?.lastError) {
          resolve(undefined);
          return;
        }
        resolve(response);
      });
    } catch {
      resolve(undefined);
    }
  });
}

const isReadResponse = (value: unknown): value is ReadChatTextResponse =>
  typeof value === "object" && value !== null && "success" in value;

const isReplaceResponse = (value: unknown): value is ReplaceChatTextResponse =>
  typeof value === "object" && value !== null && "success" in value;

/**
 * Reads the draft in the CXone composer. Rejects with a ComposerError:
 * `no-tab` with no CXone tab open, `no-response` when the tab did not answer,
 * and the content script's own `no-composer`/`ambiguous`.
 */
async function read(): Promise<ComposerSnapshot> {
  const tabId = await findCxoneTab();
  if (tabId === null) throw new ComposerError("no-tab");
  const request: ReadChatTextRequest = { type: READ_CHAT_TEXT };
  const response = await send<unknown>(tabId, request);
  if (!isReadResponse(response)) throw new ComposerError("no-response");
  if (!response.success) throw new ComposerError(response.reason);
  return { tabId, contactNo: response.contactNo, text: response.text };
}

/**
 * Replaces the draft the snapshot was read from with `payload`. The content
 * script's refusals come back as its response; a tab that did not answer
 * rejects with a ComposerError `no-response`.
 */
async function replace(
  snapshot: ComposerSnapshot,
  payload: string
): Promise<ReplaceChatTextResponse> {
  const request: ReplaceChatTextRequest = {
    type: REPLACE_CHAT_TEXT,
    payload,
    expected: snapshot.text,
    contactNo: snapshot.contactNo,
  };
  const response = await send<unknown>(snapshot.tabId, request);
  if (!isReplaceResponse(response)) throw new ComposerError("no-response");
  return response;
}

/**
 * Inserts at the caret through the template click's own message, so the text
 * lands exactly the way a template does. False on any failure; this is the
 * path the agent falls back to, and it never rejects.
 */
async function insert(text: string): Promise<boolean> {
  const tabId = await findCxoneTab();
  if (tabId === null) return false;
  const response = await send<{ success?: boolean }>(tabId, {
    type: "INSERT_CHAT_TEXT",
    payload: text,
  });
  return response?.success === true;
}

export const cxoneTab: ComposerBridge = { read, replace, insert };

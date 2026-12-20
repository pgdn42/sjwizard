// Where the user's sj-rag server is, and whether Chrome lets the panel reach it.
//
// The URL and the key are per machine and secret, so they live in
// chrome.storage.local and nowhere else: not in Firestore with the rest of the
// settings, not in the build, not in chrome.storage.sync. This module is the
// only reader and writer of that key.
//
// Reaching the server needs a host permission the manifest only lists as
// optional, because the address is the user's own and not known at build time.
// Chrome grants it per origin, on a click, so the request below has to be the
// very first thing its caller's click handler reaches.
//
// The panel is also opened as a plain browser tab during development, where the
// extension APIs are absent. There the module reports "not configured" and "no
// permission" instead of throwing.
import type { AssistConfig } from "../assist/types";
import { ASSIST_CONFIG_KEY } from "../assist/types";

function localArea(): chrome.storage.LocalStorageArea | null {
  if (typeof chrome === "undefined") return null;
  return chrome?.storage?.local ?? null;
}

function changeEvent(): chrome.storage.StorageChangedEvent | null {
  if (typeof chrome === "undefined") return null;
  return chrome?.storage?.onChanged ?? null;
}

function permissionsApi(): typeof chrome.permissions | null {
  if (typeof chrome === "undefined") return null;
  return chrome?.permissions ?? null;
}

/**
 * The host-permission pattern for a server address: its origin, any path.
 * Throws on something that is not a URL; the callers below turn that into "no".
 */
export function originPattern(baseUrl: string): string {
  return new URL(baseUrl).origin + "/*";
}

/**
 * A stored value read back as a config, or null. Storage can hold anything a
 * half-finished write or an older build left there, and a config the client
 * cannot use is the same, to the module, as none at all.
 */
function toConfig(value: unknown): AssistConfig | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<AssistConfig>;
  if (typeof candidate.baseUrl !== "string" || !candidate.baseUrl) return null;
  if (typeof candidate.apiKey !== "string") return null;
  try {
    const { protocol } = new URL(candidate.baseUrl);
    if (protocol !== "https:" && protocol !== "http:") return null;
  } catch {
    return null;
  }
  return { baseUrl: candidate.baseUrl, apiKey: candidate.apiKey };
}

/** The saved config, or null when there is none (or no storage to hold one). */
export async function getAssistConfig(): Promise<AssistConfig | null> {
  const area = localArea();
  if (!area) return null;

  try {
    const stored = await area.get(ASSIST_CONFIG_KEY);
    return toConfig(stored?.[ASSIST_CONFIG_KEY]);
  } catch (error) {
    console.warn("SJ Wizard: could not read the assistant settings.", error);
    return null;
  }
}

/**
 * Saves the config, or removes it on null. Unlike the reads, a failed write
 * rejects: the Settings tab has to be able to say the save did not happen.
 * Without storage at all (a dev tab) there is nowhere to save, and it is a
 * no-op.
 */
export async function setAssistConfig(config: AssistConfig | null): Promise<void> {
  const area = localArea();
  if (!area) return;

  if (config === null) {
    await area.remove(ASSIST_CONFIG_KEY);
    return;
  }
  // Only the two fields go in, whatever else the caller's object carries.
  await area.set({
    [ASSIST_CONFIG_KEY]: { baseUrl: config.baseUrl, apiKey: config.apiKey },
  });
}

/**
 * Calls `listener` with the new config (or null) whenever the stored one
 * changes, from this page or another. Returns the unsubscribe.
 */
export function subscribeAssistConfig(
  listener: (config: AssistConfig | null) => void
): () => void {
  const event = changeEvent();
  if (!event) return () => {};

  const onChanged = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string
  ) => {
    if (areaName !== "local" || !(ASSIST_CONFIG_KEY in changes)) return;
    listener(toConfig(changes[ASSIST_CONFIG_KEY].newValue));
  };
  event.addListener(onChanged);
  return () => event.removeListener(onChanged);
}

/** Whether Chrome has granted the server's origin. False for a bad address. */
export async function hasHostPermission(baseUrl: string): Promise<boolean> {
  const api = permissionsApi();
  if (!api) return false;

  try {
    return (await api.contains({ origins: [originPattern(baseUrl)] })) === true;
  } catch (error) {
    console.warn("SJ Wizard: could not check the sj-rag permission.", error);
    return false;
  }
}

/**
 * Asks Chrome for the server's origin; resolves to whether it was granted.
 *
 * Chrome only shows the prompt while the click that asked for it is still the
 * current user gesture, and an await hands that gesture away. So the request is
 * the first thing evaluated here, and callers must call this before their own
 * first await - never after saving, never after a check. A missing chrome or a
 * bad address throws inside the try and comes back as "not granted".
 */
export async function requestHostPermission(baseUrl: string): Promise<boolean> {
  try {
    return (
      (await chrome.permissions.request({ origins: [originPattern(baseUrl)] })) ===
      true
    );
  } catch (error) {
    console.warn("SJ Wizard: could not request the sj-rag permission.", error);
    return false;
  }
}

/**
 * Calls `listener` whenever the extension gains or loses a permission - the
 * user can revoke the host in chrome://extensions at any time. The listener is
 * told only that something changed and re-checks with hasHostPermission, which
 * also covers a grant that arrived as a broader pattern. Returns the
 * unsubscribe.
 */
export function subscribePermissions(listener: () => void): () => void {
  const api = permissionsApi();
  if (!api?.onAdded || !api?.onRemoved) return () => {};

  const onChange = () => listener();
  api.onAdded.addListener(onChange);
  api.onRemoved.addListener(onChange);
  return () => {
    api.onAdded.removeListener(onChange);
    api.onRemoved.removeListener(onChange);
  };
}

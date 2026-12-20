import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getAssistConfig,
  hasHostPermission,
  originPattern,
  requestHostPermission,
  setAssistConfig,
  subscribeAssistConfig,
  subscribePermissions,
} from "./assistConfig";

// No DOM in here. The module is a thin layer over chrome.storage.local and
// chrome.permissions, so it is tested through a fake of each: what matters is
// which key it reads and writes, what it makes of a bad stored value, and that
// the permission request happens before anything else can await.

/** The key the module owns. Spelled out here so a rename has to be deliberate. */
const KEY = "sjw:assistConfig";

type Listener = (...args: unknown[]) => void;

function fakeEvent() {
  const listeners = new Set<Listener>();
  return {
    listeners,
    addListener: (l: Listener) => listeners.add(l),
    removeListener: (l: Listener) => listeners.delete(l),
    fire: (...args: unknown[]) => listeners.forEach((l) => l(...args)),
  };
}

function installChrome(initial: Record<string, unknown> = {}) {
  const data: Record<string, unknown> = { ...initial };
  const onChanged = fakeEvent();
  const onAdded = fakeEvent();
  const onRemoved = fakeEvent();
  const local = {
    get: vi.fn(async (key: string) => (key in data ? { [key]: data[key] } : {})),
    set: vi.fn(async (items: Record<string, unknown>) => {
      Object.assign(data, items);
    }),
    remove: vi.fn(async (key: string) => {
      delete data[key];
    }),
  };
  const permissions = {
    contains: vi.fn(async (_p: { origins: string[] }) => true),
    request: vi.fn(async (_p: { origins: string[] }) => true),
    onAdded,
    onRemoved,
  };
  vi.stubGlobal("chrome", { storage: { local, onChanged }, permissions });
  return { data, local, onChanged, permissions };
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const config = { baseUrl: "https://pc.tail1234.ts.net", apiKey: "k-1" };

describe("getAssistConfig / setAssistConfig", () => {
  it("round-trips a config under its own key, and nothing else", async () => {
    const fake = installChrome({ "sjw:other": 1 });
    await setAssistConfig({ ...config, extra: "dropped" } as typeof config);
    expect(fake.data[KEY]).toEqual(config);
    expect(fake.data["sjw:other"]).toBe(1);
    expect(await getAssistConfig()).toEqual(config);
  });

  it("removes the key on null", async () => {
    const fake = installChrome({ [KEY]: config });
    await setAssistConfig(null);
    expect(KEY in fake.data).toBe(false);
    expect(await getAssistConfig()).toBeNull();
  });

  it("reads anything unusable as unconfigured", async () => {
    for (const value of [
      undefined,
      null,
      "https://x",
      { baseUrl: "", apiKey: "k" },
      { baseUrl: "https://x" },
      { baseUrl: "not a url", apiKey: "k" },
      { baseUrl: "javascript:alert(1)", apiKey: "k" },
    ]) {
      installChrome(value === undefined ? {} : { [KEY]: value });
      expect(await getAssistConfig()).toBeNull();
    }
  });

  it("reports unconfigured when the read rejects", async () => {
    const fake = installChrome({ [KEY]: config });
    fake.local.get.mockRejectedValueOnce(new Error("gone"));
    expect(await getAssistConfig()).toBeNull();
  });

  it("lets a failed write reject, so the Settings tab can say so", async () => {
    const fake = installChrome();
    fake.local.set.mockRejectedValueOnce(new Error("quota"));
    await expect(setAssistConfig(config)).rejects.toThrow("quota");
  });

  it("reports unconfigured and saves nowhere without chrome", async () => {
    expect(typeof chrome).toBe("undefined");
    expect(await getAssistConfig()).toBeNull();
    await expect(setAssistConfig(config)).resolves.toBeUndefined();
    expect(subscribeAssistConfig(() => {})).toBeTypeOf("function");
  });
});

describe("subscribeAssistConfig", () => {
  it("passes on changes to its key in the local area only", () => {
    const fake = installChrome();
    const seen: unknown[] = [];
    const off = subscribeAssistConfig((c) => seen.push(c));

    fake.onChanged.fire({ [KEY]: { newValue: config } }, "local");
    fake.onChanged.fire({ [KEY]: { newValue: config } }, "sync");
    fake.onChanged.fire({ "sjw:other": { newValue: 1 } }, "local");
    fake.onChanged.fire({ [KEY]: { oldValue: config } }, "local");
    fake.onChanged.fire({ [KEY]: { newValue: { baseUrl: 5 } } }, "local");
    expect(seen).toEqual([config, null, null]);

    off();
    expect(fake.onChanged.listeners.size).toBe(0);
  });
});

describe("host permission", () => {
  it("uses the origin plus /* as the pattern", () => {
    expect(originPattern("https://pc.tail1234.ts.net")).toBe("https://pc.tail1234.ts.net/*");
    expect(originPattern("http://127.0.0.1:8790/")).toBe("http://127.0.0.1:8790/*");
    expect(originPattern("https://host/some/path?x=1")).toBe("https://host/*");
  });

  it("checks the origin with contains", async () => {
    const fake = installChrome();
    fake.permissions.contains.mockResolvedValueOnce(false);
    expect(await hasHostPermission("http://127.0.0.1:8790")).toBe(false);
    expect(fake.permissions.contains).toHaveBeenCalledWith({
      origins: ["http://127.0.0.1:8790/*"],
    });
    expect(await hasHostPermission(config.baseUrl)).toBe(true);
  });

  it("says no for a bad address or no chrome", async () => {
    expect(await hasHostPermission(config.baseUrl)).toBe(false);
    const fake = installChrome();
    expect(await hasHostPermission("nope")).toBe(false);
    expect(fake.permissions.contains).not.toHaveBeenCalled();
  });

  it("requests synchronously, before the caller's first await", () => {
    const fake = installChrome();
    const order: string[] = [];
    fake.permissions.request.mockImplementationOnce(async () => {
      order.push("request");
      return true;
    });

    // A click handler: the request, then the save. Nothing is awaited before
    // the request call, and the request must already have been made by the
    // time the handler's own synchronous code carries on.
    const granted = requestHostPermission(config.baseUrl);
    order.push("after call");
    expect(order).toEqual(["request", "after call"]);
    expect(fake.permissions.request).toHaveBeenCalledWith({
      origins: ["https://pc.tail1234.ts.net/*"],
    });
    return expect(granted).resolves.toBe(true);
  });

  it("resolves false on a denial, a bad address or no chrome", async () => {
    expect(await requestHostPermission(config.baseUrl)).toBe(false);
    const fake = installChrome();
    fake.permissions.request.mockResolvedValueOnce(false);
    expect(await requestHostPermission(config.baseUrl)).toBe(false);
    expect(await requestHostPermission("nope")).toBe(false);
    fake.permissions.request.mockRejectedValueOnce(new Error("not optional"));
    expect(await requestHostPermission(config.baseUrl)).toBe(false);
  });

  it("tells subscribers about grants and revocations until unsubscribed", () => {
    const fake = installChrome();
    const listener = vi.fn();
    const off = subscribePermissions(listener);

    fake.permissions.onAdded.fire({ origins: ["https://x/*"] });
    fake.permissions.onRemoved.fire({ origins: ["https://x/*"] });
    expect(listener).toHaveBeenCalledTimes(2);

    off();
    expect(fake.permissions.onAdded.listeners.size).toBe(0);
    expect(fake.permissions.onRemoved.listeners.size).toBe(0);
  });

  it("subscribes to nothing without chrome", () => {
    expect(subscribePermissions(() => {})).toBeTypeOf("function");
  });
});

// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { initAutocomplete } from "./controller";
import { SAMPLE_MIRROR, staticProvider, storageProvider } from "./corpus";
import { isGhostVisible } from "./ghost";

// The controller wired to a real DOM. jsdom has no layout engine, so the one
// part that needs one - where the caret is on screen - is replaced by a stand-in
// that reads a textarea's value up to its caret and reports a fixed box. The
// rest runs as shipped: composer discovery, the matcher, the ghost.
vi.mock("./caret", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./caret")>();
  return {
    ...actual,
    readCaretContext: (el: HTMLElement) => {
      if (!(el instanceof HTMLTextAreaElement)) return null;
      const before = el.value.slice(0, el.selectionEnd ?? el.value.length);
      return {
        x: 10,
        y: 2,
        height: 16,
        windows: actual.matchWindows(before),
        textAfter: false,
        maxRightX: 400,
      };
    },
  };
});

/** jsdom lays nothing out; give the element the box it would have. */
const sized = <T extends HTMLElement>(el: T, w: number, h: number): T => {
  el.getBoundingClientRect = () =>
    ({
      width: w,
      height: h,
      top: 0,
      left: 0,
      right: w,
      bottom: h,
      x: 0,
      y: 0,
      toJSON() {},
    }) as DOMRect;
  return el;
};

const makeComposer = (): HTMLTextAreaElement => {
  const el = document.createElement("textarea");
  el.setAttribute("aria-label", "Type a message");
  document.body.appendChild(el);
  return sized(el, 400, 20);
};

/** Types `text` the way the page would see it: value, caret, input event. */
const type = (el: HTMLTextAreaElement, text: string): void => {
  el.value = text;
  el.setSelectionRange(text.length, text.length);
  el.dispatchEvent(new Event("input", { bubbles: true }));
};

const flush = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
};

const ghostText = (): string =>
  document.querySelector("[data-sjw-ghost]")?.textContent ?? "";

let teardown: (() => void) | null = null;

afterEach(() => {
  teardown?.();
  teardown = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("attaching to the composer", () => {
  it("attaches on focusin (control)", async () => {
    const composer = makeComposer();
    teardown = initAutocomplete(staticProvider(SAMPLE_MIRROR));
    await flush();
    composer.focus();

    type(composer, "Do you still");

    expect(isGhostVisible()).toBe(true);
    expect(ghostText()).toBe(" have the receipt?");
  });

  // gap-1: focusin is the only way in, and it never fires for a composer the
  // agent was already in when the script booted.
  it("attaches to a composer that already had focus when it booted", async () => {
    const composer = makeComposer();
    composer.focus();
    expect(document.activeElement).toBe(composer);

    teardown = initAutocomplete(staticProvider(SAMPLE_MIRROR));
    await flush();
    type(composer, "Do you still");

    expect(isGhostVisible()).toBe(true);
    expect(ghostText()).toBe(" have the receipt?");
  });
});

// autocomplete-lang-8: an extension reload orphans the content script in the
// open tab. Modelled the way Chrome does it: runtime.id goes undefined, storage
// rejects, onChanged stops dispatching - and the page's DOM listeners, which
// hold the old corpus, keep firing.
describe("after the extension context is invalidated", () => {
  const KEY = "sjw:chatTemplates";

  const fakeChrome = () => {
    const runtime: { id?: string } = { id: "ext-v1" };
    let orphaned = false;
    const api = {
      runtime,
      storage: {
        local: {
          get: async (key: string) => {
            if (orphaned) throw new Error("Extension context invalidated.");
            return key === KEY ? { [KEY]: SAMPLE_MIRROR } : {};
          },
        },
        onChanged: {
          addListener: () => {},
          removeListener: () => {
            if (orphaned) throw new Error("Extension context invalidated.");
          },
        },
      },
    };
    return {
      api,
      reloadExtension() {
        orphaned = true;
        runtime.id = undefined;
      },
    };
  };

  const start = async () => {
    const chromeFake = fakeChrome();
    vi.stubGlobal("chrome", chromeFake.api);
    const composer = makeComposer();
    teardown = initAutocomplete(storageProvider());
    await flush();
    composer.focus();
    type(composer, "Do you still");
    expect(isGhostVisible()).toBe(true);
    return { chromeFake, composer };
  };

  it("drops the ghost and stops serving the old corpus on the next keystroke", async () => {
    const { chromeFake, composer } = await start();
    chromeFake.reloadExtension();

    const tab = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    expect(() => composer.dispatchEvent(tab)).not.toThrow();

    expect(isGhostVisible()).toBe(false);
    expect(document.querySelector("[data-sjw-ghost]")).toBeNull();
    // Nothing was claimed: Tab is the page's again, and nothing went in.
    expect(tab.defaultPrevented).toBe(false);
    expect(composer.value).toBe("Do you still");

    // Torn down, not just hidden: more typing offers nothing.
    type(composer, "Do you still h");
    expect(isGhostVisible()).toBe(false);
  });

  it("does not attach on the next focus once the context is gone", async () => {
    const { chromeFake, composer } = await start();
    composer.blur();
    chromeFake.reloadExtension();

    expect(() => composer.focus()).not.toThrow();
    type(composer, "Do you still");

    expect(isGhostVisible()).toBe(false);
  });
});

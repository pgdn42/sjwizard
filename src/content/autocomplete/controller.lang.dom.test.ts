// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { initAutocomplete } from "./controller";
import { staticProvider } from "./corpus";
import { isGhostVisible } from "./ghost";
import type { ChatTemplateMirror, MirrorTemplate } from "./types";
import {
  CHAT_CARD,
  EN_DISPOSITION_PANEL,
  SECOND_CHAT_CARD,
} from "../capture/fixtures";

// The controller asking the page which language the chat on screen is in, and
// the matcher using the answer to settle a tie between a template's two sides
// (autocomplete-lang-1, autocomplete-lang-2). The page is built from the
// capture's own fixtures, so the queue is read through the shipped reader.
//
// jsdom has no layout engine, so where the caret is on screen is replaced by a
// stand-in, the same one controller.dom.test.ts uses.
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

const type = (el: HTMLTextAreaElement, text: string): void => {
  el.value = text;
  el.setSelectionRange(text.length, text.length);
  el.dispatchEvent(new Event("input", { bubbles: true }));
};

const pressTab = (el: HTMLElement): void => {
  el.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })
  );
};

const flush = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
};

const ghostText = (): string =>
  document.querySelector("[data-sjw-ghost]")?.textContent ?? "";

const tpl = (
  id: string,
  contentSE: string,
  contentEN: string,
  meta: Partial<MirrorTemplate> = {}
): MirrorTemplate => ({
  id,
  labelSE: id,
  contentSE,
  labelEN: id,
  contentEN,
  completeWhole: false,
  triggersSE: [],
  triggersEN: [],
  ...meta,
});

const mirror = (...templates: MirrorTemplate[]): ChatTemplateMirror => ({
  updatedAt: "2026-01-01T00:00:00.000Z",
  templates,
});

const SE_PANEL = EN_DISPOSITION_PANEL.split("SJ_CI_EN_App").join("SJ_CI_SE_App");

/** The page around the composer, as each kind of chat renders it. */
const PAGES: Record<string, string> = {
  "an EN-queue panel": EN_DISPOSITION_PANEL,
  "an SE-queue panel": SE_PANEL,
  "an EN webchat alone in the rail": CHAT_CARD,
  "an SE webchat alone in the rail": SECOND_CHAT_CARD,
  "a page that does not say": "",
};

const start = async (
  page: string,
  corpus: ChatTemplateMirror
): Promise<HTMLTextAreaElement> => {
  document.body.innerHTML = page;
  const composer = makeComposer();
  teardown = initAutocomplete(staticProvider(corpus));
  await flush();
  composer.focus();
  return composer;
};

let teardown: (() => void) | null = null;

afterEach(() => {
  teardown?.();
  teardown = null;
  document.body.innerHTML = "";
});

describe("the chat's language", () => {
  const SHARED_CODE = mirror(
    tpl("bn", "Kan du skicka bokningsnumret?", "Could you send the booking number?", {
      triggersSE: ["bn"],
      triggersEN: ["bn"],
    })
  );
  const SE_OFFER = " → Kan du skicka bokningsnumret?";
  const EN_OFFER = " → Could you send the booking number?";

  it.each([
    ["an EN-queue panel", EN_OFFER],
    ["an EN webchat alone in the rail", EN_OFFER],
    ["an SE-queue panel", SE_OFFER],
    ["an SE webchat alone in the rail", SE_OFFER],
    ["a page that does not say", SE_OFFER],
  ])("fires a code shared by both languages from %s", async (page, offer) => {
    const composer = await start(PAGES[page], SHARED_CODE);
    type(composer, "bn");
    expect(isGhostVisible()).toBe(true);
    expect(ghostText()).toBe(offer);
  });

  it("accepts the English side of a shared code in an English chat", async () => {
    const composer = await start(PAGES["an EN-queue panel"], SHARED_CODE);
    type(composer, "bn");
    pressTab(composer);
    await flush();
    expect(composer.value).toBe("Could you send the booking number?");
  });

  const SHARED_OPENING = mirror(
    tpl("bi", "Hello there. Välkommen till SJ.", "Hello there. Welcome to SJ.")
  );

  it.each([
    ["an EN-queue panel", " Welcome to SJ."],
    ["an SE-queue panel", " Välkommen till SJ."],
    ["a page that does not say", " Välkommen till SJ."],
  ])(
    "completes a shared first sentence and chains in the language of %s",
    async (page, chained) => {
      const composer = await start(PAGES[page], SHARED_OPENING);
      type(composer, "Hello th");
      expect(ghostText()).toBe("ere.");

      pressTab(composer);
      await flush();
      expect(composer.value).toBe("Hello there.");
      // The next sentence follows the template the first one came from.
      expect(isGhostVisible()).toBe(true);
      expect(ghostText()).toBe(chained);
    }
  );

  it("offers the whole EN template over a truncated SE copy in an English chat", async () => {
    const composer = await start(
      PAGES["an EN-queue panel"],
      mirror(
        tpl("promoted", "Could you send", "Could you send your booking number? Thanks.", {
          completeWhole: true,
        })
      )
    );
    type(composer, "Could you se");
    expect(ghostText()).toBe("nd your booking number? Thanks.");
  });

  it("follows an interaction switch to a chat in the other language", async () => {
    const composer = await start(PAGES["an EN-queue panel"], SHARED_CODE);
    type(composer, "bn");
    expect(ghostText()).toBe(EN_OFFER);

    // The workspace unmounts the transcript panel and mounts the next one's;
    // the composer here stays, so only the panel says the chat changed.
    document.getElementById("interaction-space")?.remove();
    const holder = document.createElement("div");
    holder.innerHTML = SE_PANEL;
    document.body.prepend(holder);

    type(composer, "b");
    type(composer, "bn");
    expect(ghostText()).toBe(SE_OFFER);
  });
});

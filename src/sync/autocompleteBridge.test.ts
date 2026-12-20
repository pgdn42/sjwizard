import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatTemplateData } from "../types";
import type {
  ChatTemplateMirror,
  MirrorTemplate,
} from "../content/autocomplete/types";
import {
  mirrorChatTemplates,
  toMirrorTemplate,
  upsertIntoPayload,
  upsertTemplateInMirror,
} from "./autocompleteBridge";

// No DOM in here: the bridge is a mapping, a list edit and a storage write.
//
// The mapping and the list edit are pure and are tested directly. The wrapper
// around them is tested through a fake storage area, because what matters about
// it is which key it reads and what it leaves behind under that key - the same
// payload the content script later reads out of chrome.storage.local.

/** The key the bridge owns. Spelled out here so a rename has to be deliberate. */
const KEY = "sjw:chatTemplates";

/** A fixed clock, so `updatedAt` can be asserted rather than approximated. */
const NOW = "2026-07-27T05:00:00.000Z";

/** The stamp of a mirror written before the one under test. */
const EARLIER = "2026-07-27T04:00:00.000Z";

/** A Firestore doc with every field the modal writes today. */
const doc = (
  over: Partial<ChatTemplateData> = {}
): ChatTemplateData & { id: string } => ({
  id: "t-boka",
  labelSE: "Fråga efter bokningsnummer",
  contentSE: "Hej! Kan du skicka ditt bokningsnummer?",
  labelEN: "Ask for booking number",
  contentEN: "Hi! Could I have your booking number?",
  visibility: "private",
  ownerId: "u-1",
  completeWhole: false,
  triggersSE: ["bok"],
  triggersEN: ["book"],
  ...over,
});

/** A template as the mirror carries it. Distinct per id, so a swap shows up. */
const mirrored = (id: string): MirrorTemplate => ({
  id,
  labelSE: `${id} SE`,
  contentSE: `${id} innehåll`,
  labelEN: `${id} EN`,
  contentEN: `${id} content`,
  completeWhole: false,
  triggersSE: [],
  triggersEN: [],
});

const mirror = (...ids: string[]): ChatTemplateMirror => ({
  updatedAt: EARLIER,
  templates: ids.map(mirrored),
});

/** Keeps a warning out of the test output while it is being asserted on. */
const mutedWarn = () => vi.spyOn(console, "warn").mockImplementation(() => {});

/**
 * A storage area backed by one plain object. It clones on the way out the way
 * chrome does, so a bridge that edited the payload it was handed instead of
 * writing a new one would be caught here rather than in the browser.
 */
const fakeArea = (stored?: unknown) => {
  const cells: { [key: string]: unknown } = {};
  if (stored !== undefined) cells[KEY] = stored;
  return {
    cells,
    get: vi.fn(async (key: string): Promise<unknown> => ({
      [key]: structuredClone(cells[key]),
    })),
    set: vi.fn(async (items: { [key: string]: unknown }): Promise<void> => {
      Object.assign(cells, items);
    }),
  };
};

/** Installs a fake area as the extension's storage, and hands it back. */
const withStorage = (stored?: unknown) => {
  const area = fakeArea(stored);
  vi.stubGlobal("chrome", { storage: { local: area } });
  return area;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("mirrorChatTemplates", () => {
  it("writes the list in the order it was handed, without the id-less", async () => {
    // The canonical write, pinned here because the upsert shares its mapping:
    // the two have to keep producing the same payload for the same doc.
    const area = withStorage(mirror("stale"));

    await mirrorChatTemplates([
      doc({ id: "a" }),
      doc({ id: undefined }),
      doc({ id: "b" }),
    ]);

    expect(area.cells[KEY]).toEqual({
      updatedAt: NOW,
      templates: [
        toMirrorTemplate(doc({ id: "a" })),
        toMirrorTemplate(doc({ id: "b" })),
      ],
    });
  });
});

describe("toMirrorTemplate", () => {
  it("carries the mirror fields and nothing else", () => {
    // Notably not visibility, ownerId or createdAt: the content script has no
    // use for them, and storage is not the place to park them.
    expect(toMirrorTemplate(doc({ createdAt: NOW }))).toEqual({
      id: "t-boka",
      labelSE: "Fråga efter bokningsnummer",
      contentSE: "Hej! Kan du skicka ditt bokningsnummer?",
      labelEN: "Ask for booking number",
      contentEN: "Hi! Could I have your booking number?",
      completeWhole: false,
      triggersSE: ["bok"],
      triggersEN: ["book"],
    });
  });

  it("coalesces the fields a legacy doc lacks to their empty values", () => {
    const legacy = doc({
      labelEN: undefined,
      contentEN: undefined,
      completeWhole: undefined,
      triggersSE: undefined,
      triggersEN: undefined,
    });

    expect(toMirrorTemplate(legacy)).toMatchObject({
      labelEN: "",
      contentEN: "",
      completeWhole: false,
      triggersSE: [],
      triggersEN: [],
    });
  });

  it("keeps the strings in a trigger field and nothing else", () => {
    const corrupt = doc({
      triggersSE: ["bok", 7, null, "ok"] as unknown as string[],
      triggersEN: "book" as unknown as string[],
    });

    expect(toMirrorTemplate(corrupt)).toMatchObject({
      triggersSE: ["bok", "ok"],
      triggersEN: [],
    });
  });

  it.each([
    ["contentSE", "Hej! Jag heter @Namn.", "contentEN"],
    ["contentEN", "Your case number is @Ärendenummer", "contentSE"],
  ] as const)("leaves out %s while it still has a field in it", (field, content, other) => {
    // The history page saves templates with no panel there to fill them in.
    const result = toMirrorTemplate(doc({ [field]: content }));

    expect(result[field]).toBe("");
    expect(result[other]).toBe(doc()[other]);
  });

  it("keeps an @ that is not a field", () => {
    const contentSE = "Mejla kundservice@example.com eller @Okänd";

    expect(toMirrorTemplate(doc({ contentSE })).contentSE).toBe(contentSE);
  });

  it("passes text through untrimmed", () => {
    expect(toMirrorTemplate(doc({ contentSE: "  Hej!\n\n" }))).toMatchObject({
      contentSE: "  Hej!\n\n",
    });
  });
});

describe("upsertIntoPayload", () => {
  it("replaces the entry with the same id where it already sits", () => {
    const payload = mirror("a", "b", "c");
    const edited: MirrorTemplate = { ...mirrored("b"), contentSE: "Nytt" };

    const result = upsertIntoPayload(payload, edited);

    expect(result.templates.map((t) => t.id)).toEqual(["a", "b", "c"]);
    expect(result.templates[1]).toEqual(edited);
  });

  it("leaves every other entry exactly as it found it", () => {
    const payload = mirror("a", "b", "c");
    const [first, , last] = payload.templates;

    const result = upsertIntoPayload(payload, mirrored("b"));

    // Same objects, not merely equal ones: nothing on the way past re-maps a
    // template the panel wrote.
    expect(result.templates[0]).toBe(first);
    expect(result.templates[2]).toBe(last);
  });

  it("appends an unknown id at the end, where it ranks lowest", () => {
    const result = upsertIntoPayload(mirror("a", "b"), mirrored("c"));

    expect(result.templates.map((t) => t.id)).toEqual(["a", "b", "c"]);
  });

  it("leaves the payload it was handed alone", () => {
    const payload = mirror("a", "b");

    upsertIntoPayload(payload, mirrored("c"));

    expect(payload.templates.map((t) => t.id)).toEqual(["a", "b"]);
    expect(payload.updatedAt).toBe(EARLIER);
  });

  it.each([
    ["nothing stored", undefined],
    ["a null value", null],
    ["an envelope with no list", {}],
    ["a list that is not one", { templates: "bok" }],
    ["something else entirely", "sjw:chatTemplates"],
  ])("writes a one-template mirror over %s", (_case, stored) => {
    // The degraded state is correct rather than merely safe: the panel has
    // never mirrored, so one template is more corpus than the content script
    // had, and the next panel open replaces it with the canonical list.
    const result = upsertIntoPayload(stored, mirrored("a"));

    expect(result).toEqual({ updatedAt: NOW, templates: [mirrored("a")] });
  });

  it("survives a list with junk in it, and keeps the junk", () => {
    // Not the bridge's to clean: the reader already filters unreadable entries,
    // and dropping them here would rewrite a neighbour this save never touched.
    const payload = { updatedAt: EARLIER, templates: [null, mirrored("b")] };

    const result = upsertIntoPayload(payload, mirrored("b"));

    expect(result.templates[0]).toBe(null);
    expect(result.templates[1]).toEqual(mirrored("b"));
  });

  it.each([
    ["replacing", mirror("a"), "a"],
    ["appending", mirror("a"), "b"],
    ["starting from nothing", undefined, "a"],
  ])("stamps the write time when %s", (_case, payload, id) => {
    expect(upsertIntoPayload(payload, mirrored(id)).updatedAt).toBe(NOW);
  });
});

describe("upsertTemplateInMirror", () => {
  it("writes the upserted payload back under the mirror key", async () => {
    const area = withStorage(mirror("a", "b"));
    const edited = doc({ id: "b", contentSE: "Nytt" });

    await upsertTemplateInMirror(edited);

    expect(area.get).toHaveBeenCalledWith(KEY);
    const written = area.cells[KEY] as ChatTemplateMirror;
    expect(written.updatedAt).toBe(NOW);
    expect(written.templates.map((t) => t.id)).toEqual(["a", "b"]);
    expect(written.templates[1]).toEqual(toMirrorTemplate(edited));
  });

  it("does nothing at all without the extension storage", async () => {
    // The panel also runs as a plain browser tab in development.
    await expect(upsertTemplateInMirror(doc())).resolves.toBeUndefined();
  });

  it("does not touch storage for a template with no id", async () => {
    // Same rule as the canonical write, which filters the id-less out: an entry
    // under an empty id is one no later upsert could find again.
    const area = withStorage(mirror("a"));

    await upsertTemplateInMirror(doc({ id: "" }));

    expect(area.get).not.toHaveBeenCalled();
    expect(area.set).not.toHaveBeenCalled();
  });

  it("warns and returns when storage refuses the write", async () => {
    const warn = mutedWarn();
    const area = withStorage(mirror("a"));
    area.set.mockRejectedValueOnce(new Error("quota"));

    await expect(upsertTemplateInMirror(doc())).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("SJ Wizard:"),
      expect.any(Error)
    );
  });
});

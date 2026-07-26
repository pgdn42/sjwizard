import { describe, expect, it } from "vitest";
import { asMirror } from "./corpus";

// Only the shape guard is covered here. The chrome.storage halves around it
// need the extension APIs and are exercised in the browser instead.

/** A template as the panel wrote it before the v2 metadata existed. */
const preV2 = {
  id: "a",
  labelSE: "Hälsning",
  contentSE: "Hej!",
  labelEN: "Greeting",
  contentEN: "Hi!",
};

const payload = (...templates: unknown[]) => ({
  updatedAt: "2026-01-01T00:00:00.000Z",
  templates,
});

describe("asMirror", () => {
  it("defaults the metadata a pre-v2 payload does not carry", () => {
    expect(asMirror(payload(preV2))?.templates).toEqual([
      { ...preV2, completeWhole: false, triggersSE: [], triggersEN: [] },
    ]);
  });

  it("keeps metadata that is well formed", () => {
    const template = {
      ...preV2,
      completeWhole: true,
      triggersSE: ["bok", "bnr"],
      triggersEN: ["book"],
    };
    expect(asMirror(payload(template))?.templates).toEqual([template]);
  });

  it("drops trigger entries that are not strings", () => {
    expect(
      asMirror(payload({ ...preV2, triggersSE: ["bok", 7, null, "bnr"] }))
        ?.templates[0].triggersSE
    ).toEqual(["bok", "bnr"]);
  });

  it("coalesces metadata of the wrong type", () => {
    const [template] =
      asMirror(
        payload({
          ...preV2,
          completeWhole: "yes",
          triggersSE: "bok",
          triggersEN: null,
        })
      )?.templates ?? [];
    expect(template).toEqual({
      ...preV2,
      completeWhole: false,
      triggersSE: [],
      triggersEN: [],
    });
  });

  it("never drops a template over its metadata", () => {
    const mirror = asMirror(
      payload(
        { ...preV2, id: "keep-1", completeWhole: 1 },
        { ...preV2, id: "keep-2", triggersSE: {} }
      )
    );
    expect(mirror?.templates.map((t) => t.id)).toEqual(["keep-1", "keep-2"]);
  });

  it("still drops a template missing the fields the matcher needs", () => {
    const mirror = asMirror(
      payload(
        preV2,
        { ...preV2, id: undefined },
        { ...preV2, contentSE: undefined },
        { ...preV2, contentEN: 42 },
        null
      )
    );
    expect(mirror?.templates.map((t) => t.id)).toEqual(["a"]);
  });

  it("still reads a payload that is not a mirror as no corpus", () => {
    expect(asMirror(null)).toBeNull();
    expect(asMirror("nope")).toBeNull();
    expect(asMirror({})).toBeNull();
    expect(asMirror({ templates: "nope" })).toBeNull();
  });

  it("defaults a missing timestamp to an empty string", () => {
    expect(asMirror({ templates: [] })).toEqual({
      updatedAt: "",
      templates: [],
    });
  });
});

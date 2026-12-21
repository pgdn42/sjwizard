import { describe, expect, it } from "vitest";
import type { ChatTemplateData } from "../types";
import {
  chatTemplateLabel,
  chatTemplateMatches,
  effectiveChatLang,
  hasChatLang,
  preferredChatLang,
  sortChatTemplates,
} from "./chatTemplateSort";

function tpl(over: Partial<ChatTemplateData>): ChatTemplateData {
  return {
    id: "x",
    labelSE: "",
    contentSE: "",
    labelEN: "",
    contentEN: "",
    visibility: "private",
    ownerId: "u",
    completeWhole: false,
    triggersSE: [],
    triggersEN: [],
    ...over,
  };
}

const bilingual = tpl({
  id: "bi",
  labelSE: "Hälsning",
  contentSE: "Hej!",
  labelEN: "Greeting",
  contentEN: "Hello!",
});
const seOnly = tpl({ id: "se", labelSE: "Tack", contentSE: "Tack för idag." });
const enOnly = tpl({ id: "en", labelEN: "Bye", contentEN: "Goodbye!" });

describe("sortChatTemplates", () => {
  it("sorts an English-only template by its English label, not as '' at the top", () => {
    const oland = tpl({ id: "o", labelSE: "Åland", contentSE: "o" });
    expect(sortChatTemplates([oland, tpl({ id: "z", labelSE: "Zeta", contentSE: "z" })], []).map((t) => t.id)).toEqual(["z", "o"]);
    const zeta = tpl({ id: "z", labelSE: "Zeta", contentSE: "z" });
    const alfa = tpl({ id: "a", labelSE: "Alfa", contentSE: "a" });
    const mitt = tpl({ id: "m", labelEN: "Middle", contentEN: "m" });
    const ids = sortChatTemplates([zeta, mitt, alfa], []).map((t) => t.id);
    expect(ids).toEqual(["a", "m", "z"]);
  });

  it("still puts the saved order first", () => {
    const ids = sortChatTemplates([bilingual, seOnly, enOnly], ["se"]).map(
      (t) => t.id
    );
    expect(ids[0]).toBe("se");
  });

  it("does not throw on legacy docs that lack the label fields", () => {
    const legacy = { id: "l", contentSE: "text" } as unknown as ChatTemplateData;
    expect(() => sortChatTemplates([legacy, bilingual], [])).not.toThrow();
  });
});

describe("one-language helpers", () => {
  it("counts a language as present only when it has content", () => {
    expect(hasChatLang(seOnly, "EN")).toBe(false);
    expect(hasChatLang(tpl({ labelEN: "Only a label", contentEN: "  " }), "EN")).toBe(
      false
    );
    expect(hasChatLang(enOnly, "EN")).toBe(true);
  });

  it("borrows the other label, then the text, when a label is missing", () => {
    expect(chatTemplateLabel(enOnly, "SE")).toBe("Bye");
    expect(chatTemplateLabel(seOnly, "EN")).toBe("Tack");
    expect(chatTemplateLabel(tpl({ contentEN: "Just text" }), "EN")).toBe("Just text");
  });

  it("matches search on either label, and on text only when no label exists", () => {
    expect(chatTemplateMatches(enOnly, "bye")).toBe(true);
    expect(chatTemplateMatches(bilingual, "hello")).toBe(false);
    expect(chatTemplateMatches(tpl({ contentSE: "Välkommen" }), "välk")).toBe(true);
    expect(chatTemplateMatches(seOnly, " tack ")).toBe(true);
    expect(chatTemplateMatches(seOnly, " ")).toBe(true);
    expect(chatTemplateMatches(tpl({}), "")).toBe(true);
  });

  it("prefers the only language a template has", () => {
    expect(preferredChatLang(enOnly, "")).toBe("EN");
    expect(preferredChatLang(seOnly, "tack")).toBe("SE");
    expect(preferredChatLang(bilingual, "greet")).toBe("EN");
    expect(preferredChatLang(bilingual, "")).toBe("SE");
    expect(preferredChatLang(undefined, "x")).toBe("SE");
  });

  it("reads a chosen language that the row lacks as the one it has", () => {
    expect(effectiveChatLang(seOnly, "EN")).toBe("SE");
    expect(effectiveChatLang(enOnly, "SE")).toBe("EN");
    expect(effectiveChatLang(bilingual, "EN")).toBe("EN");
  });
});

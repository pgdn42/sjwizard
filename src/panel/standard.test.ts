import { describe, expect, it } from "vitest";
import type { FormData } from "../types";
import { linkFrom } from "./buttons";
import { fill, tokenize } from "./engine";
import { ALL_MODULES, LIST_MODULES } from "./fields";
import { DEFAULT_THEME } from "./ports";
import { standardSettings, standardTemplates } from "./standard";
import { layoutsOf } from "./useSettings";

const evf = {
  caseNumber: "1-100",
  decision: "50%",
  trainNumber: "421",
  departureDate: "2026-12-19T08:10",
  departureStation: "Stockholm C",
  arrivalStation: "Göteborg C",
  delay: "75",
  producer: "",
};
const mk = { caseNumber: "1-200", category: "Mat", decision: "Godkänd", compensation: "150" };

const full = (withSubs: boolean): FormData => ({
  ersattning: {
    ...evf,
    subCases: withSubs
      ? [
          { ...evf, id: "a", caseNumber: undefined, caseNumbers: ["1-101"], trainNumber: "538" },
          { ...evf, id: "b", caseNumber: undefined, caseNumbers: ["1-102"], trainNumber: "612" },
        ]
      : [],
  },
  merkostnader: { ...mk, subCases: withSubs ? [{ ...mk, id: "c", caseNumber: "1-201" }] : [] },
  ticket: { bookingNumber: "KLM4821X", cardNumber: "4571", cost: "90417733" },
  templates: { selectedTemplate: "", templateContent: "" },
  notes: { bookingNumber: "KLM4821X", newBookingNumber: "PRT0093B", extraNote: "x", notesContent: "Ringer i morgon." },
});

const KINDS = ["extension", "web"] as const;
const buttonsOf = (kind: (typeof KINDS)[number]) =>
  Object.values(standardSettings(kind).copyConfig).flatMap((buttons) => buttons ?? []);
const templates = LIST_MODULES.flatMap((list) => standardTemplates(list, "me"));
const templateTexts = templates.flatMap((t) => [t.contentSE, t.contentEN]);

/** Every @ left outside a field is a name the engine does not know. */
const strayAts = (text: string) => tokenize(text).filter((s) => !s.field && s.text.includes("@"));

describe("the standard settings", () => {
  it.each(KINDS)("start as a first visit, with every module in one layout (%s)", (kind) => {
    const settings = standardSettings(kind);
    expect(settings).toMatchObject({ welcomed: false, userName: "", theme: DEFAULT_THEME, activeLayoutId: "1" });
    expect(layoutsOf(settings)).toEqual([{ id: "1", name: "Standard" }]);
    expect(Object.keys(settings.savedLayouts)).toEqual(["1"]);
    expect(settings.savedLayouts["1"].map((m) => m.id)).toEqual(ALL_MODULES);
  });

  it("do not hide the layouts of somebody whose settings have no list of them", () => {
    const old = {
      savedLayouts: { "1": [], "2": [], "3": [] },
      layoutNames: { "1": "EVF", "2": "Chatt", "3": "MK" },
      activeLayoutId: "1",
    };
    expect(layoutsOf({ ...standardSettings("web"), ...old }).map((l) => l.name)).toEqual(["EVF", "Chatt", "MK"]);
  });

  it.each(KINDS)("have buttons that fill completely, with and without underärenden (%s)", (kind) => {
    for (const button of buttonsOf(kind)) {
      expect(strayAts(button.template), button.id).toEqual([]);
      for (const withSubs of [false, true]) {
        const filled = fill(button.template, { forms: full(withSubs), userName: "Elin" });
        expect(filled.gaps, button.id).toEqual([]);
        expect(filled.text, button.id).not.toMatch(/[@{}]/);
      }
    }
    const ids = buttonsOf(kind).map((b) => b.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("log one line per underärende in the extension, and the case itself when there are none", () => {
    const log = standardSettings("extension").copyConfig.ersattning?.[1].template ?? "";
    expect(fill(log, { forms: full(true), userName: "" }).text).toBe(
      "Huvudärende 1-100\n1-101 EVF 50% TÅG 538 2026-12-19\n1-102 EVF 50% TÅG 612 2026-12-19"
    );
    expect(fill(log, { forms: full(false), userName: "" }).text).toBe("1-100 EVF 50% TÅG 421 2026-12-19");
  });

  it("use none of the underärenden's fields on the web", () => {
    const scopes = buttonsOf("web").flatMap((b) => tokenize(b.template).map((s) => s.field?.scope));
    expect(scopes).not.toContain("sub");
    expect(scopes).not.toContain("head");
  });

  it.each(KINDS)("open the train's page on sj.se, and no other address (%s)", (kind) => {
    const links = buttonsOf(kind).filter((b) => b.type === "link");
    expect(links.map((b) => b.label)).toEqual(["Tåginfo"]);
    expect(linkFrom(fill(links[0].template, { forms: full(false), userName: "" }).text)).toBe(
      "https://www.sj.se/trafikinformation/tag/421?date=2026-12-19"
    );
    const copied = buttonsOf(kind).filter((b) => b.type === "copy");
    expect(copied.map((b) => b.template).join("\n")).not.toMatch(/https?:|[Ff]örsening/);
    expect(templateTexts.join("\n")).not.toMatch(/https?:|www\.|\.se\b/);
  });
});

describe("the standard templates", () => {
  it("are private, owned, named and written in both languages", () => {
    expect(standardTemplates("chat", "me")).toHaveLength(6);
    expect(standardTemplates("templates", "me")).toHaveLength(1);
    for (const t of templates) {
      expect(t).toMatchObject({ ownerId: "me", visibility: "private" });
      for (const text of [t.labelSE, t.contentSE, t.labelEN, t.contentEN]) expect(text.trim()).not.toBe("");
    }
  });

  it("fill completely and have no unknown @", () => {
    for (const text of templateTexts) {
      expect(strayAts(text), text).toEqual([]);
      const filled = fill(text, { forms: full(false), userName: "Elin" });
      expect(filled.gaps, text).toEqual([]);
      expect(filled.usesSubCases, text).toBe(false);
    }
  });

  it("need nothing but a name in the chat", () => {
    const fields = standardTemplates("chat", "me").flatMap((t) =>
      tokenize(`${t.contentSE}\n${t.contentEN}`).flatMap((s) => (s.field ? [s.field.name] : []))
    );
    expect(new Set(fields)).toEqual(new Set(["Namn"]));
  });

  it("use the same fields in both languages", () => {
    const fieldsIn = (text: string) =>
      tokenize(text)
        .flatMap((s) => (s.field ? [s.field.name] : []))
        .sort();
    for (const t of templates) expect(fieldsIn(t.contentEN), t.labelSE).toEqual(fieldsIn(t.contentSE));
  });
});

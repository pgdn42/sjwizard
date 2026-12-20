import { describe, expect, it } from "vitest";
import type { FormData } from "../types";
import {
  applySuggestion,
  convertLegacy,
  fieldEndingAt,
  fill,
  isLegacy,
  suggest,
  tokenize,
  withCurrentNames,
  type FillContext,
} from "./engine";
import { FIELDS, FIELD_GROUPS, fieldsOfCell } from "./fields";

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
const subs = [
  { ...evf, id: "a", caseNumber: undefined, caseNumbers: ["1-101"], decision: "100%", trainNumber: "538", delay: "134" },
  { ...evf, id: "b", caseNumber: undefined, caseNumbers: ["1-102", "1-103"], trainNumber: "612", delay: "" },
];

function context(withSubs: boolean, patch: Partial<FillContext> = {}): FillContext {
  const forms: FormData = {
    ersattning: { ...evf, subCases: withSubs ? subs : [] },
    merkostnader: { caseNumber: "1-200", category: "Mat", decision: "Godkänd", compensation: "150", subCases: [] },
    ticket: { bookingNumber: "KLM4821X", cardNumber: "", cost: "90417733" },
    templates: { selectedTemplate: "", templateContent: "" },
    notes: { bookingNumber: "", newBookingNumber: "PRT0093B", extraNote: "", notesContent: "" },
  };
  return { forms, userName: "Elin", ...patch };
}

const LOG = "Huvudärende @Huvudärende\n@Underärende-ärendenummer, tåg @Underärende-tågnummer, @Underärende-beslut\n/@Namn";

describe("fields", () => {
  it("have unique names, all of them in a group", () => {
    const names = FIELDS.map((f) => f.name);
    expect(new Set(names).size).toBe(names.length);
    expect(FIELD_GROUPS.flatMap((g) => g.fields).length).toBe(names.length);
  });

  it("differ between the huvudärende's cell and the underärende's", () => {
    expect(fieldsOfCell("ersattning", "decision", "main").map((f) => f.name)).toEqual(["Beslut"]);
    expect(fieldsOfCell("ersattning", "decision", "sub").map((f) => f.name)).toEqual(["Underärende-beslut"]);
  });

  it("follow the number cell's label, and the date cell gives both halves", () => {
    expect(fieldsOfCell("ersattning", "caseNumber", "main").map((f) => f.name)).toEqual(["Ärendenummer"]);
    expect(fieldsOfCell("ersattning", "caseNumber", "main", true).map((f) => f.name)).toEqual(["Huvudärende"]);
    expect(fieldsOfCell("ersattning", "departureDate", "sub").map((f) => f.name)).toEqual([
      "Underärende-avgångsdatum",
      "Underärende-avgångstid",
    ]);
  });
});

describe("tokenize", () => {
  it("finds fields next to punctuation and each other, not inside words", () => {
    const names = (text: string) => tokenize(text).flatMap((s) => (s.field ? [s.field.name] : []));
    expect(names("@Avgångsstation-@Ankomststation, @Nytt bokningsnummer.")).toEqual([
      "Avgångsstation",
      "Ankomststation",
      "Nytt bokningsnummer",
    ]);
    expect(names("@Beslutet är @Underärende-beslut")).toEqual(["Underärende-beslut"]);
    expect(names("kund@example.com")).toEqual([]);
  });

  it("still knows the names an underärende's fields had at first", () => {
    const old = "@Under-beslut, @MK-under-ärendenummer";
    expect(tokenize(old).flatMap((s) => (s.field ? [s.field.name] : []))).toEqual([
      "Underärende-beslut",
      "MK-underärende-ärendenummer",
    ]);
    expect(withCurrentNames(old)).toBe("@Underärende-beslut, @MK-underärende-ärendenummer");
    expect(fill("@Under-beslut", context(true)).text).toBe("100%\n50%");
    expect(withCurrentNames("Ny: @Noterat bokningsnummer")).toBe("Ny: @Noteringar-bokningsnummer");
  });

  it("puts the text back together unchanged", () => {
    expect(tokenize(LOG).map((s) => s.text).join("")).toBe(LOG);
  });

  it("knows the field just before the caret", () => {
    expect(fieldEndingAt("tåg @Tågnummer ok", 14)).toBe("@Tågnummer");
    expect(fieldEndingAt("tåg @Tågnummer ok", 15)).toBeNull();
  });
});

describe("fill", () => {
  it("writes a line once per underärende", () => {
    expect(fill(LOG, context(true)).text).toBe(
      "Huvudärende 1-100\n1-101, tåg 538, 100%\n1-102, 1-103, tåg 612, 50%\n/Elin"
    );
  });

  it("uses the huvudärende when there are none, without the Huvudärende line", () => {
    expect(fill(LOG, context(false)).text).toBe("1-100, tåg 421, 50%\n/Elin");
  });

  it("writes only the underärende the button was pressed on", () => {
    const sub = { module: "ersattning" as const, id: "a" };
    expect(fill("@Underärende-ärendenummer @Underärende-beslut", context(true, { sub })).text).toBe("1-101 100%");
  });

  it("reads the huvudärende for its own fields, whatever underärenden there are", () => {
    expect(fill("@Beslut, @Underärende-beslut", context(true)).text).toBe("50%, 100%\n50%, 50%");
    expect(fill("@Beslut", context(true)).text).toBe("50%");
  });

  it("splits the date", () => {
    expect(fill("?d=@Avgångsdatum&t=@Avgångstid", context(false)).text).toBe("?d=2026-12-19&t=08:10");
  });

  it("names what is empty, and the cell it is in", () => {
    const out = fill("@Kortnummer / @Underärende-försening", context(true));
    expect(out.text).toBe(" / 134\n / ");
    expect(out.gaps).toEqual(["Kortnummer", "Underärende-försening"]);
    expect(out.gapCells).toEqual(["ticket//cardNumber", "ersattning/b/delay"]);
  });

  it("points at the huvudärende's cell when that is what was used", () => {
    const ctx = context(false);
    ctx.forms.ersattning.delay = "";
    expect(fill("@Underärende-försening", ctx).gapCells).toEqual(["ersattning//delay"]);
  });

  it("reports what it cannot know instead of guessing", () => {
    const ctx = context(true, { sub: { module: "ersattning", id: "gone" } });
    expect(fill("@Underärende-beslut", ctx)).toMatchObject({ text: "", gaps: ["Underärende-beslut"] });

    const both = context(true);
    const mk = { caseNumber: "2-1", category: "Mat", decision: "Godkänd", compensation: "100" };
    both.forms.merkostnader.subCases = [{ ...mk, id: "m1" }];
    expect(fill("@Underärende-tågnummer @Underärende-ersättning", both).text).toBe("538 100\n612 100");
    both.forms.merkostnader.subCases = [{ ...mk, id: "m1" }, { ...mk, id: "m2", compensation: "900" }];
    expect(fill("@Underärende-tågnummer @Underärende-ersättning", both).gaps).toEqual(["Underärende-ersättning"]);
  });

  it("keeps empty lines and text without fields", () => {
    expect(fill("Hej!\n\nMvh", context(false)).text).toBe("Hej!\n\nMvh");
  });

  it("still runs an old text", () => {
    const old = "{{#loop_ersattning}}\n{underarende.ersattning.trainNumber}: {underarende.ersattning.decision}\n{{/loop}}";
    expect(isLegacy(old)).toBe(true);
    expect(fill(old, context(true)).text).toBe("538: 100%\n612: 50%");
    const sub = { module: "ersattning" as const, id: "a" };
    expect(fill("{subcase.decision}", context(true, { sub })).text).toBe("100%");
  });
});

describe("suggest", () => {
  it("offers the fields a pasted link already contains", () => {
    const link = "https://example.com/tag/421?datum=2026-12-19";
    const found = suggest(link, context(false));
    expect(found).toEqual([
      { value: "2026-12-19", field: "Avgångsdatum" },
      { value: "421", field: "Tågnummer" },
    ]);
    expect(found.reduce(applySuggestion, link)).toBe("https://example.com/tag/@Tågnummer?datum=@Avgångsdatum");
  });

  it("does not see a number inside another", () => {
    expect(suggest("14210", context(false))).toEqual([]);
  });

  it("says underärende when only an underärende has the value", () => {
    expect(suggest("tåg 538", context(true))).toEqual([{ value: "538", field: "Underärende-tågnummer" }]);
  });

  it("leaves a longer value alone when the shorter one inside it is swapped", () => {
    const ctx = context(false);
    ctx.forms.ticket.bookingNumber = "421-999";
    const [longer, shorter] = suggest("421-999 421", ctx);
    expect([longer.field, shorter.field]).toEqual(["Bokningsnummer", "Tågnummer"]);
    expect(applySuggestion("421-999 421", shorter)).toBe("421-999 @Tågnummer");
  });

  it("offers nothing that would run into the text after it", () => {
    expect(suggest("?beslut=50%25", context(false))).toEqual([]);
  });

  it("leaves the fields already there alone", () => {
    expect(suggest("@Tågnummer", context(false))).toEqual([]);
    expect(applySuggestion("421 @Namn", { value: "421", field: "Tågnummer" })).toBe("@Tågnummer @Namn");
  });
});

describe("convertLegacy", () => {
  it("turns plain placeholders into fields", () => {
    expect(convertLegacy("Beslut: {ersattning.decision}\n{merkostnader.compensation} {ticket.cost}")).toEqual({
      text: "Beslut: @Beslut\n@Ersättning @Beställningsnummer",
      complete: true,
    });
    expect(convertLegacy("{ersattning.departureDateWithTime}").text).toBe("@Avgångsdatum @Avgångstid");
  });

  it("drops loops and if/else, and the result says the same", () => {
    const old =
      "{{#if_has_subcases}}\nHuvudärende {ersattning.caseNumber}\n{{#loop_ersattning}}\n{underarende.ersattning.trainNumber} {decision}\n{{/loop}}\n{{else}}\n{ersattning.trainNumber} {ersattning.decision}\n{{/if}}";
    const { text, complete } = convertLegacy(old);
    expect(complete).toBe(true);
    expect(text).toBe("Huvudärende @Huvudärende\n@Underärende-tågnummer @Underärende-beslut");
    for (const withSubs of [true, false]) {
      expect(fill(text, context(withSubs)).text).toBe(fill(old, context(withSubs)).text.trim());
    }
  });

  it("reads subcase.* as the module the button belongs to", () => {
    expect(convertLegacy("{subcase.category}", "merkostnader").text).toBe("@Underärende-kategori");
  });

  it("says so when something has no counterpart", () => {
    expect(convertLegacy("{ersattning.producer}").complete).toBe(false);
  });

  // Each of these once claimed to be complete and gave a different result.
  it.each([
    ["an else that says something else", "{{#if_has_subcases}}Godkänd{{else}}Avslag{{/if}}"],
    ["a loop over several lines", "{{#loop_ersattning}}Tåg {trainNumber}\nBeslut {decision}{{/loop}}"],
    ["a loop that is empty without underärenden", "{{#loop_ersattning}}{decision}{{/loop}}"],
    ["the first underärende only", "{underarende.ersattning.decision}"],
    ["text running into the field", "{ersattning.delay}min"],
  ])("keeps %s as it was", (_, old) => {
    expect(convertLegacy(old, "ersattning").complete).toBe(false);
  });

  it("judges a button by the row it sits on", () => {
    expect(convertLegacy("{underarende.ersattning.decision} {decision}", "ersattning", true)).toEqual({
      text: "@Underärende-beslut @Underärende-beslut",
      complete: true,
    });
    // There the old engine read the underärende's date, not the huvudärende's.
    expect(convertLegacy("{ersattning.departureDate}", "ersattning", true).complete).toBe(false);
    expect(convertLegacy("{ersattning.departureDate}", "ersattning").complete).toBe(true);
  });
});

describe("old texts", () => {
  it("are recognised with an index in them, and typed braces are not", () => {
    expect(fill("{ersattning.subCases.0.decision}", context(true)).text).toBe("100%");
    expect(fill("Skriv {så här}, {ok}", context(true)).text).toBe("Skriv {så här}, {ok}");
  });

  it("get an added @field filled in too", () => {
    expect(fill("{ersattning.decision} /@Namn", context(false)).text).toBe("50% /Elin");
  });
});

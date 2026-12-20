import { describe, expect, it } from "vitest";
import type { FormData } from "../../types";
import { applySiebel, type SiebelPayload } from "./siebelForms";

const blank = (): FormData => ({
  ersattning: {
    caseNumber: "",
    decision: "AVSLAG",
    trainNumber: "",
    departureDate: "",
    departureStation: "",
    arrivalStation: "",
    delay: "",
    producer: "",
    subCases: [],
  },
  ticket: { bookingNumber: "", cardNumber: "", cost: "" },
  merkostnader: { caseNumber: "", category: "Mat", decision: "Godkänd", compensation: "", subCases: [] },
  templates: { selectedTemplate: "", templateContent: "" },
  notes: { bookingNumber: "", newBookingNumber: "", extraNote: "", notesContent: "Ringt kunden" },
});

/** As the content script sends it: every key there, null where the page had nothing. */
const page = (over: SiebelPayload): SiebelPayload => ({
  compensation: null,
  underkategori: null,
  relatedErsattningCase: null,
  caseType: null,
  mainCaseNumber: null,
  departureStation: null,
  arrivalStation: null,
  trainNumber: null,
  delay: null,
  caseNumber: null,
  bookingNumber: null,
  cost: null,
  cardNumber: null,
  departureDate: null,
  ...over,
});
const JOURNEY = {
  trainNumber: "421",
  departureDate: "2026-12-19T08:10",
  departureStation: "Malmö C",
  arrivalStation: "Stockholm C",
  delay: "75",
};
const evfMain = (over: SiebelPayload = {}) =>
  page({ caseType: "Huvudärende - RTG", caseNumber: "1-1", ...JOURNEY, ...over });
const evfSub = (caseNumber: string, over: SiebelPayload = {}) =>
  page({ caseType: "RTG", mainCaseNumber: "1-1", caseNumber, ...JOURNEY, ...over });
const mkMain = (over: SiebelPayload = {}) =>
  page({ caseType: "Huvudärende - Merkostnad", caseNumber: "2-1", compensation: "150", ...over });
const mkSub = (caseNumber: string, over: SiebelPayload = {}) =>
  page({ caseType: "Kundserviceärende", mainCaseNumber: "2-1", caseNumber, compensation: "90", ...over });

const read = (...pages: (SiebelPayload | null | undefined)[]) =>
  pages.reduce<FormData>((forms, p) => applySiebel(forms, p), blank());

describe("a huvudärende", () => {
  it("fills försening and the ticket", () => {
    const forms = read(evfMain({ bookingNumber: "ABC1234", cost: "695", cardNumber: "77" }));
    expect(forms.ersattning).toMatchObject({ caseNumber: "1-1", ...JOURNEY });
    expect(forms.ticket).toEqual({ bookingNumber: "ABC1234", cost: "695", cardNumber: "77" });
    expect(forms.merkostnader).toEqual(blank().merkostnader);
    expect(forms.notes.notesContent).toBe("Ringt kunden");
  });

  it("fills merkostnader without touching försening, whatever the page also says", () => {
    const forms = read(evfMain(), mkMain({ underkategori: "Hotell", trainNumber: "999", delay: "5" }));
    expect(forms.merkostnader).toMatchObject({ caseNumber: "2-1", category: "Hotell", compensation: "150" });
    expect(forms.ersattning).toMatchObject({ caseNumber: "1-1", ...JOURNEY });
  });

  it("does not put a försening's amount in merkostnader", () => {
    expect(read(evfMain({ compensation: "347" })).merkostnader.compensation).toBe("");
  });

  it("is also a kundserviceärende with nothing above it", () => {
    const forms = read(page({ caseType: "Kundserviceärende", caseNumber: "2-7", underkategori: "transport" }));
    expect(forms.merkostnader).toMatchObject({ caseNumber: "2-7", category: "Transport", subCases: [] });
  });

  it("is one by its type, even with the last page's huvudärende still on it", () => {
    const forms = read(mkMain({ mainCaseNumber: "9-9" }));
    expect(forms.merkostnader).toMatchObject({ caseNumber: "2-1", subCases: [] });
    expect(forms.ersattning).toEqual(blank().ersattning);
  });
});

describe("what is missing from a page", () => {
  it("never overwrites anything", () => {
    const before = read(evfMain(), evfSub("1-2", { trainNumber: "538" }), mkMain(), mkSub("2-2"));
    const again = [
      page({ caseType: "Huvudärende - RTG", caseNumber: "1-1", delay: "", trainNumber: " " }),
      page({ caseType: "RTG", mainCaseNumber: "1-1", caseNumber: "1-2" }),
      page({ caseType: "Huvudärende - Merkostnad", caseNumber: "2-1" }),
      page({ caseType: "Kundserviceärende", mainCaseNumber: "2-1", caseNumber: "2-2" }),
    ].reduce(applySiebel, before);
    expect(again).toEqual(before);
  });

  it("changes nothing without a case number", () => {
    expect(read(page({ caseType: "RTG", mainCaseNumber: "1-1", ...JOURNEY }))).toEqual(blank());
  });

  it.each([[undefined], [null], [{}], [{ caseNumber: "" }], ["nonsense"], [{ caseNumber: 7, caseType: {} }]])(
    "never throws: %j",
    (payload) => {
      expect(applySiebel(blank(), payload as SiebelPayload)).toEqual(blank());
    }
  );

  it("does not guess a module for a page without a type, if that could cost something", () => {
    expect(read(page({ caseNumber: "1-5" }))).toEqual(blank());
    const loaded = read(evfMain(), evfSub("1-2"));
    expect(applySiebel(loaded, page({ caseNumber: "5-5", trainNumber: "12" }))).toEqual(loaded);
  });

  it("takes a page without a type for what is already loaded, or for a first försening", () => {
    const loaded = read(mkMain(), mkSub("2-2"));
    expect(applySiebel(loaded, page({ caseNumber: "2-2", compensation: "91" })).merkostnader.subCases[0]).toMatchObject({
      compensation: "91",
    });
    expect(read(page({ caseNumber: "1-5", trainNumber: "12" })).ersattning).toMatchObject({
      caseNumber: "1-5",
      trainNumber: "12",
    });
  });
});

describe("an underärende", () => {
  it("gets a row with its module's fields and no others", () => {
    const forms = read(
      evfSub("1-2", { compensation: "90", underkategori: "Mat", bookingNumber: "X" }),
      mkSub("2-2", { underkategori: "Hotell", ...JOURNEY })
    );
    expect(forms.ersattning.caseNumber).toBe("1-1");
    expect(forms.ersattning.subCases).toEqual([
      { id: expect.any(String), caseNumbers: ["1-2"], decision: "AVSLAG", producer: "", ...JOURNEY },
    ]);
    expect(forms.merkostnader.subCases).toEqual([
      { id: expect.any(String), caseNumber: "2-2", category: "Hotell", decision: "Godkänd", compensation: "90" },
    ]);
    // The huvudärende's own fields are not the underärende's.
    expect(forms.ersattning.trainNumber).toBe("");
    expect(forms.ticket.bookingNumber).toBe("");
  });

  it("read again updates its row and keeps the decision and the id", () => {
    const once = read(evfSub("1-2"));
    once.ersattning.subCases[0].decision = "50%";
    const twice = applySiebel(once, evfSub("1-2", { delay: "134" }));
    expect(twice.ersattning.subCases).toEqual([{ ...once.ersattning.subCases[0], delay: "134" }]);
  });

  it("stays one when the page does not say whose it is", () => {
    const loaded = read(evfMain(), evfSub("1-2", { trainNumber: "538" }), evfSub("1-3", { trainNumber: "12" }));
    const again = applySiebel(loaded, evfSub("1-2", { mainCaseNumber: null, trainNumber: "538", delay: "80" }));
    expect(again.ersattning.caseNumber).toBe("1-1");
    expect(again.ersattning.subCases.map((s) => s.delay)).toEqual(["80", "75"]);
  });

  it("shares a row with another one for the same journey", () => {
    const forms = read(evfSub("1-2", { delay: null }), evfSub("1-3"), evfSub("1-4", { trainNumber: "538" }));
    expect(forms.ersattning.subCases.map((s) => [s.caseNumbers, s.delay])).toEqual([
      [["1-2", "1-3"], "75"],
      [["1-4"], "75"],
    ]);
    // And finds its way back to it.
    expect(applySiebel(forms, evfSub("1-3")).ersattning.subCases).toEqual(forms.ersattning.subCases);
  });

  it("does not share a row on half a journey", () => {
    const half = { departureDate: null, departureStation: null, arrivalStation: null };
    expect(read(evfSub("1-2", half), evfSub("1-3", half)).ersattning.subCases).toHaveLength(2);
  });

  it("gets an id that is the same every time, and nobody else's", () => {
    const [a] = read(evfSub("1-2")).ersattning.subCases;
    const [b] = read(evfSub("1-2")).ersattning.subCases;
    expect(a.id).toBe(b.id);

    // The row's number has been corrected by hand, and the first case comes back.
    const edited = read(evfSub("1-2"));
    edited.ersattning.subCases[0].caseNumbers = ["1-9"];
    const ids = applySiebel(edited, evfSub("1-2", { trainNumber: "3" })).ersattning.subCases.map((s) => s.id);
    expect(new Set(ids).size).toBe(2);
  });

  it("copes with rows that have no list of numbers", () => {
    const forms = read(evfMain());
    forms.ersattning.subCases = [{ ...read(evfSub("1-2")).ersattning.subCases[0], caseNumbers: undefined, caseNumber: "1-2" }];
    const shared = applySiebel(forms, evfSub("1-3"));
    expect(shared.ersattning.subCases.map((s) => s.caseNumbers)).toEqual([["1-2", "1-3"]]);
  });
});

describe("a page still being drawn", () => {
  const loaded = [evfMain(), evfSub("1-2"), evfSub("1-3", { trainNumber: "538" })];

  it("does not throw away loaded underärenden before it says whose it is", () => {
    const halfway = page({ caseType: "RTG", caseNumber: "1-4" });
    const forms = read(...loaded, halfway);
    expect(forms).toEqual(read(...loaded));
    expect(applySiebel(forms, evfSub("1-4", { trainNumber: "612" })).ersattning.subCases).toHaveLength(3);
  });

  it("opens another case once it is certain that nothing is above it", () => {
    const forms = read(...loaded, page({ caseType: "RTG", caseNumber: "9-1", mainCaseNumber: "" }));
    expect(forms.ersattning).toMatchObject({ caseNumber: "9-1", subCases: [] });
  });
});

describe("going to another case", () => {
  it("leaves nothing of the old one in the module", () => {
    const before = read(evfMain(), evfSub("1-2", { trainNumber: "538" }), mkMain(), mkSub("2-2"));
    before.ersattning.decision = "100%";
    const after = applySiebel(before, page({ caseType: "Huvudärende - RTG", caseNumber: "7-7", trainNumber: "12" }));
    expect(after.ersattning).toEqual({ ...blank().ersattning, caseNumber: "7-7", trainNumber: "12" });
    expect(after.merkostnader).toEqual(before.merkostnader);

    const mk = applySiebel(before, mkSub("8-2", { mainCaseNumber: "8-1" }));
    expect(mk.merkostnader).toMatchObject({ caseNumber: "8-1", compensation: "", subCases: [{ caseNumber: "8-2" }] });
    expect(mk.merkostnader.subCases).toHaveLength(1);
    expect(mk.ersattning).toEqual(before.ersattning);
  });

  it("keeps what was typed before a first case number arrived", () => {
    const typed = blank();
    typed.ersattning.delay = "62";
    typed.ersattning.decision = "50%";
    const forms = applySiebel(typed, evfMain({ delay: null }));
    expect(forms.ersattning).toMatchObject({ caseNumber: "1-1", delay: "62", decision: "50%", trainNumber: "421" });
  });
});

describe("the försening a merkostnad belongs to", () => {
  it("fills in an empty number", () => {
    expect(read(mkMain({ relatedErsattningCase: "1-1" })).ersattning.caseNumber).toBe("1-1");
    expect(read(mkSub("2-2", { relatedErsattningCase: "1-1" })).ersattning.caseNumber).toBe("1-1");
  });

  it("never replaces one", () => {
    const forms = read(evfMain(), evfSub("1-2"), mkSub("2-2", { relatedErsattningCase: "6-6" }));
    expect(forms.ersattning).toEqual(read(evfMain(), evfSub("1-2")).ersattning);
  });
});

describe("the forms handed in", () => {
  it("are neither changed nor shared", () => {
    const before = read(evfMain(), evfSub("1-2"), mkSub("2-2"));
    const copy = structuredClone(before);
    const after = applySiebel(before, evfSub("1-3"));
    expect(before).toEqual(copy);
    expect(after.ersattning).not.toBe(before.ersattning);
    expect(after.ersattning.subCases[0]).not.toBe(before.ersattning.subCases[0]);
    expect(after.merkostnader.subCases).not.toBe(before.merkostnader.subCases);
    expect(after.notes).not.toBe(before.notes);
  });

  it("do not share new rows with each other either", () => {
    const [a, b] = [read(evfSub("1-2")), read(evfSub("1-2"))];
    a.ersattning.subCases[0].decision = "100%";
    expect(b.ersattning.subCases[0].decision).toBe("AVSLAG");
  });
});

// A case read from Siebel, put into the forms.
//
// The content script reads the page again whenever something on it moves, often
// while it is half drawn. So a value that is missing means "not known", never
// "empty", and nothing that is missing may change anything.

import type { ErsattningData, FormData, MerkostnadData } from "../../types";
import { CATEGORIES, type CaseModuleId } from "../fields";

/** What src/content/index.ts sends. Any of it can be missing. */
export interface SiebelPayload {
  caseType?: string | null;
  caseNumber?: string | null;
  /** The huvudärende's number, on an underärende's page. */
  mainCaseNumber?: string | null;
  /** On a merkostnad: the försening it belongs to. */
  relatedErsattningCase?: string | null;
  underkategori?: string | null;
  compensation?: string | null;
  trainNumber?: string | null;
  departureDate?: string | null;
  departureStation?: string | null;
  arrivalStation?: string | null;
  delay?: string | null;
  bookingNumber?: string | null;
  cost?: string | null;
  cardNumber?: string | null;
}

type Key = keyof SiebelPayload;
type Values = Partial<Record<Key, string>>;
type SubCase = ErsattningData | MerkostnadData;

const MERKOSTNAD_TYPES = ["Kundserviceärende", "Huvudärende - Merkostnad"];
const JOURNEY = ["trainNumber", "departureDate", "departureStation", "arrivalStation"] as const;
const TRAVEL = [...JOURNEY, "delay"] as const;
const TICKET = ["bookingNumber", "cost", "cardNumber"] as const;

// Functions, so that no two rows ever share one object. The date starts empty:
// today's would look like something Siebel had said.
const blankErsattning = () => ({
  decision: "AVSLAG",
  trainNumber: "",
  departureDate: "",
  departureStation: "",
  arrivalStation: "",
  delay: "",
  producer: "",
});
const blankMerkostnad = () => ({ category: "Mat", decision: "Godkänd", compensation: "" });

/** Only what the page actually said. */
function known(payload: SiebelPayload | null | undefined): Values {
  const values: Values = {};
  for (const [key, value] of Object.entries(payload ?? {})) {
    if (typeof value === "string" && value.trim()) values[key as Key] = value.trim();
  }
  return values;
}

const pick = <K extends Key>(values: Values, keys: readonly K[]) =>
  Object.fromEntries(keys.filter((key) => values[key]).map((key) => [key, values[key]])) as Partial<
    Record<K, string>
  >;

function merkostnadValues({ underkategori, compensation }: Values): Partial<MerkostnadData> {
  // Siebel need not agree with the select's options on capital letters.
  const category =
    CATEGORIES.find((c) => c.toLowerCase() === underkategori?.toLowerCase()) ?? underkategori;
  return { ...(category && { category }), ...(compensation && { compensation }) };
}

/** A row holds several numbers once underärenden for one journey share it. */
function numbersOf(row: SubCase): string[] {
  const several = "caseNumbers" in row ? row.caseNumbers : undefined;
  return (several?.length ? several : [row.caseNumber ?? ""])
    .flatMap((numbers) => numbers.split(","))
    .map((number) => number.trim())
    .filter(Boolean);
}
const rowOf = <T extends SubCase>(rows: T[], caseNumber: string): T | undefined =>
  rows.find((row) => numbersOf(row).includes(caseNumber));

/** From the number, so that reading a case twice gives it the same id. */
function newId(rows: SubCase[], module: CaseModuleId, caseNumber: string): string {
  const base = `${module}-${caseNumber}`;
  let id = base;
  for (let n = 2; rows.some((row) => row.id === id); n++) id = `${base}-${n}`;
  return id;
}

/** Null when the page does not say enough to tell the two modules apart. */
function moduleOf(values: Values, caseNumber: string, forms: FormData): CaseModuleId | null {
  const { caseType, relatedErsattningCase, mainCaseNumber } = values;
  if (MERKOSTNAD_TYPES.includes(caseType ?? "") || relatedErsattningCase) return "merkostnader";
  if (caseType) return "ersattning";

  // No type: follow what is loaded, and guess only where nothing can be lost.
  const { ersattning, merkostnader } = forms;
  if (merkostnader.caseNumber === caseNumber || rowOf(merkostnader.subCases, caseNumber)) return "merkostnader";
  if (ersattning.caseNumber === caseNumber || rowOf(ersattning.subCases, caseNumber)) return "ersattning";
  const fits = !ersattning.caseNumber || ersattning.caseNumber === mainCaseNumber;
  return fits && TRAVEL.some((key) => values[key]) ? "ersattning" : null;
}

/** Gives the module its huvudärende, leaving nothing behind from another one. */
function openCase(forms: FormData, module: CaseModuleId, caseNumber: string) {
  const before = forms[module].caseNumber?.trim();
  if (before && before !== caseNumber) {
    if (module === "ersattning") forms.ersattning = { ...blankErsattning(), subCases: [] };
    else forms.merkostnader = { caseNumber, ...blankMerkostnad(), subCases: [] };
  }
  forms[module].caseNumber = caseNumber;
}

/** A train on a day, between two stations. Less than that could be any journey. */
const journeyOf = (row: ErsattningData): string | null =>
  row.trainNumber && row.departureDate ? JOURNEY.map((key) => row[key]).join("|") : null;

/** Folds the rows for the same journey as `row` into the first of them. */
function shareRow(rows: ErsattningData[], row: ErsattningData): ErsattningData[] {
  const journey = journeyOf(row);
  if (!journey) return rows;
  const [first, ...others] = rows.filter((r) => journeyOf(r) === journey);
  if (others.length === 0) return rows;
  first.caseNumbers = [...new Set([first, ...others].flatMap(numbersOf))];
  first.delay ||= others.find((r) => r.delay)?.delay ?? "";
  return rows.filter((r) => !others.includes(r));
}

function readSubCase(forms: FormData, module: CaseModuleId, caseNumber: string, values: Values) {
  if (module === "merkostnader") {
    const rows = forms.merkostnader.subCases;
    let row = rowOf(rows, caseNumber);
    if (!row) {
      row = { id: newId(rows, module, caseNumber), caseNumber, ...blankMerkostnad() };
      rows.push(row);
    }
    Object.assign(row, merkostnadValues(values));
    return;
  }
  const rows = forms.ersattning.subCases;
  let row = rowOf(rows, caseNumber);
  if (!row) {
    row = { id: newId(rows, module, caseNumber), caseNumbers: [caseNumber], ...blankErsattning() };
    rows.push(row);
  }
  Object.assign(row, pick(values, TRAVEL));
  forms.ersattning.subCases = shareRow(rows, row);
}

/** New forms with the case in them. The forms passed in are never touched or shared. */
export function applySiebel(forms: FormData, payload: SiebelPayload | null | undefined): FormData {
  const next = structuredClone(forms);
  next.ersattning.subCases ??= [];
  next.merkostnader.subCases ??= [];

  const values = known(payload);
  const { caseNumber, mainCaseNumber, caseType, relatedErsattningCase } = values;
  const module = caseNumber ? moduleOf(values, caseNumber, next) : null;
  if (!caseNumber || !module) return next;

  // A page that says it is a huvudärende is one, even if the field for the case
  // above it still holds what the last page had.
  const isMain = caseType?.startsWith("Huvudärende") || mainCaseNumber === caseNumber;
  const above = isMain ? undefined : mainCaseNumber;
  if (above) openCase(next, module, above);

  // A loaded underärende stays one when the page leaves out whose it is.
  if (above || (!isMain && rowOf<SubCase>(next[module].subCases, caseNumber))) {
    readSubCase(next, module, caseNumber, values);
  } else {
    // "Not there" is not "empty": a page still being drawn shows an underärende
    // before it shows whose it is. That is too little to throw loaded ones away on.
    const unsure = !isMain && typeof payload?.mainCaseNumber !== "string";
    if (unsure && next[module].subCases.length > 0 && next[module].caseNumber !== caseNumber) return next;
    openCase(next, module, caseNumber);
    if (module === "ersattning") Object.assign(next.ersattning, pick(values, TRAVEL));
    else Object.assign(next.merkostnader, merkostnadValues(values));
    Object.assign(next.ticket, pick(values, TICKET));
  }

  if (module === "merkostnader" && relatedErsattningCase && !next.ersattning.caseNumber?.trim()) {
    next.ersattning.caseNumber = relatedErsattningCase;
  }
  return next;
}

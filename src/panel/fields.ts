// Every field a button or template can use, and every cell the forms show.
//
// A field is written into a text as @Name. The name says which row it reads:
// @Beslut is the huvudärende's own, @Underärende-beslut is an underärende's. What you
// click is what you get, and the cell labels here are the names' only source.

import type { ErsattningData, FormData, MerkostnadData } from "../types";

export type CaseModuleId = "ersattning" | "merkostnader";
export type FormModuleId = CaseModuleId | "ticket" | "notes";
export type ListModuleId = "chat" | "templates";
export type ModuleId = FormModuleId | ListModuleId;

export const FORM_MODULES: FormModuleId[] = ["ersattning", "merkostnader", "ticket", "notes"];
export const LIST_MODULES: ListModuleId[] = ["chat", "templates"];
export const ALL_MODULES: ModuleId[] = [...FORM_MODULES, ...LIST_MODULES];
export const isFormModule = (id: string): id is FormModuleId =>
  (FORM_MODULES as string[]).includes(id);
export const isListModule = (id: string): id is ListModuleId =>
  (LIST_MODULES as string[]).includes(id);
export const isCaseModule = (id: string): id is CaseModuleId =>
  id === "ersattning" || id === "merkostnader";

export const MODULE_TITLES: Record<ModuleId, string> = {
  ersattning: "Ersättning vid försening",
  merkostnader: "Merkostnader",
  ticket: "Biljett",
  notes: "Noteringar",
  chat: "Chattmallar",
  templates: "Mallar",
};

/**
 * Which row a field reads.
 * - main: the form itself (for a case module, the huvudärende)
 * - sub: an underärende; a line using one is written once per underärende
 * - head: the huvudärende's number in that role, so only when there are underärenden
 * - me: not from a form at all
 */
export type Scope = "main" | "sub" | "head" | "me";

export interface Field {
  /** What follows the @ in a text. Unique. */
  name: string;
  /** What its cell says in the form. Two forms can have a cell of the same name. */
  label: string;
  module: FormModuleId | "me";
  scope: Scope;
  /** The cell it lives in, and the property it reads there. */
  cell: string;
  read: (row: never) => string;
}

export type CellKind = "text" | "number" | "date" | "area" | "decision" | "approval" | "category";

export interface Cell {
  /** The property the cell edits; for the date cell, the one date-time value. */
  key: string;
  label: string;
  kind: CellKind;
  /** flex shorthand, so that cells wrap and fill at any module width. */
  flex: string;
  /** Begins a line of its own however wide the module is. */
  startsLine?: boolean;
}

export const DECISIONS = ["AVSLAG", "25%", "50%", "75%", "100%"];
export const APPROVALS = ["Godkänd", "Avslag"];
export const CATEGORIES = ["Mat", "Transport", "Hotell"];

export const CELLS: Record<FormModuleId, Cell[]> = {
  ersattning: [
    { key: "caseNumber", label: "Ärendenummer", kind: "text", flex: "1 1 92px" },
    { key: "decision", label: "Beslut", kind: "decision", flex: "1 1 74px" },
    { key: "trainNumber", label: "Tågnummer", kind: "text", flex: "1 1 62px" },
    { key: "departureDate", label: "Avgångsdatum", kind: "date", flex: "1 1 116px" },
    { key: "departureStation", label: "Avgångsstation", kind: "text", flex: "3 1 110px", startsLine: true },
    { key: "arrivalStation", label: "Ankomststation", kind: "text", flex: "3 1 110px" },
    { key: "delay", label: "Försening", kind: "number", flex: "0 0 106px" },
  ],
  merkostnader: [
    { key: "caseNumber", label: "Ärendenummer", kind: "text", flex: "1 1 92px" },
    { key: "decision", label: "Beslut", kind: "approval", flex: "1 1 80px" },
    { key: "category", label: "Kategori", kind: "category", flex: "1 1 80px" },
    { key: "compensation", label: "Ersättning", kind: "text", flex: "0 0 106px" },
  ],
  ticket: [
    { key: "bookingNumber", label: "Bokningsnummer", kind: "text", flex: "1 1 100px" },
    { key: "cost", label: "Beställningsnummer", kind: "text", flex: "1 1 104px" },
    { key: "cardNumber", label: "Kortnummer", kind: "text", flex: "1 1 100px" },
  ],
  notes: [
    { key: "bookingNumber", label: "Bokningsnummer", kind: "text", flex: "1 1 100px" },
    { key: "newBookingNumber", label: "Nytt bokningsnummer", kind: "text", flex: "1 1 112px" },
    { key: "extraNote", label: "Extra notering", kind: "text", flex: "1 1 100px" },
    { key: "notesContent", label: "Anteckningar", kind: "area", flex: "1 1 100%" },
  ],
};

/** A module's cells, line by line. The text area is not among them. */
export const linesOf = (module: FormModuleId): Cell[][] =>
  CELLS[module]
    .filter((cell) => cell.kind !== "area")
    .reduce<Cell[][]>((lines, cell) => {
      if (cell.startsLine || lines.length === 0) lines.push([]);
      lines[lines.length - 1].push(cell);
      return lines;
    }, []);

type Row = Record<string, unknown>;
const prop = (key: string) => (row: never) => {
  const value = (row as Row)[key];
  return value === undefined || value === null ? "" : String(value);
};
// "2026-12-19T08:10" in one property; a text may want either half.
const datePart = (row: never) => prop("departureDate")(row).split("T")[0];
const timePart = (row: never) => (prop("departureDate")(row).split("T")[1] ?? "").slice(0, 5);
/** Siebel can report several underärenden for one journey; they share a row. */
const subNumber = (row: never) => {
  const { caseNumbers, caseNumber } = row as { caseNumbers?: string[]; caseNumber?: string };
  return caseNumbers?.length ? caseNumbers.join(", ") : caseNumber ?? "";
};

const labelOf = (module: Field["module"], scope: Scope, name: string, cell: string) => {
  if (module === "me") return name;
  if (scope === "head") return "Huvudärende";
  // The date's cell is two fields, and only says the name of the first.
  if (/avgångstid$/i.test(name)) return "Avgångstid";
  return CELLS[module].find((c) => c.key === cell)?.label ?? name;
};

type Def = [name: string, cell: string, read?: Field["read"]];
const define = (module: Field["module"], scope: Scope, defs: Def[]): Field[] =>
  defs.map(([name, cell, read]) => ({
    name,
    label: labelOf(module, scope, name, cell),
    module,
    scope,
    cell,
    read: read ?? prop(cell),
  }));

export const FIELDS: Field[] = [
  ...define("ersattning", "main", [
    ["Ärendenummer", "caseNumber"],
    ["Beslut", "decision"],
    ["Tågnummer", "trainNumber"],
    ["Avgångsdatum", "departureDate", datePart],
    ["Avgångstid", "departureDate", timePart],
    ["Avgångsstation", "departureStation"],
    ["Ankomststation", "arrivalStation"],
    ["Försening", "delay"],
  ]),
  ...define("ersattning", "head", [["Huvudärende", "caseNumber"]]),
  ...define("ersattning", "sub", [
    ["Underärende-ärendenummer", "caseNumber", subNumber],
    ["Underärende-beslut", "decision"],
    ["Underärende-tågnummer", "trainNumber"],
    ["Underärende-avgångsdatum", "departureDate", datePart],
    ["Underärende-avgångstid", "departureDate", timePart],
    ["Underärende-avgångsstation", "departureStation"],
    ["Underärende-ankomststation", "arrivalStation"],
    ["Underärende-försening", "delay"],
  ]),
  ...define("merkostnader", "main", [
    ["MK-ärendenummer", "caseNumber"],
    ["MK-beslut", "decision"],
    ["Kategori", "category"],
    ["Ersättning", "compensation"],
  ]),
  ...define("merkostnader", "head", [["MK-huvudärende", "caseNumber"]]),
  ...define("merkostnader", "sub", [
    ["MK-underärende-ärendenummer", "caseNumber", subNumber],
    ["MK-underärende-beslut", "decision"],
    ["Underärende-kategori", "category"],
    ["Underärende-ersättning", "compensation"],
  ]),
  ...define("ticket", "main", [
    ["Bokningsnummer", "bookingNumber"],
    ["Beställningsnummer", "cost"],
    ["Kortnummer", "cardNumber"],
  ]),
  ...define("notes", "main", [
    ["Noteringar-bokningsnummer", "bookingNumber"],
    ["Nytt bokningsnummer", "newBookingNumber"],
    ["Extra notering", "extraNote"],
    ["Anteckningar", "notesContent"],
  ]),
  ...define("me", "me", [
    ["Namn", "userName"],
    ["Dagens datum", "today"],
  ]),
];

/** What some fields were called at first, such as @Under-beslut. Saved texts still say so. */
const oldName = (name: string) =>
  name === "Noteringar-bokningsnummer" ? "Noterat bokningsnummer" : name.replace(/nderärende-/, "nder-");

const BY_NAME = new Map(FIELDS.flatMap((f) => [[oldName(f.name), f], [f.name, f]] as const));
export const fieldNamed = (name: string): Field | undefined => BY_NAME.get(name);
/** Every name a text may use, old ones included. */
export const ALL_NAMES = [...BY_NAME.keys()];

export const subCasesOf = (
  forms: FormData,
  module: CaseModuleId
): (ErsattningData | MerkostnadData)[] => forms[module].subCases ?? [];

/**
 * The fields a click on a cell can insert: one, or date and time for the date
 * cell. The huvudärende's number cell is labelled "Huvudärende" once there are
 * underärenden, and then inserts the field of that name.
 */
export function fieldsOfCell(
  module: FormModuleId,
  cell: string,
  row: "main" | "sub",
  hasSubCases = false
): Field[] {
  const scope: Scope = row === "main" && cell === "caseNumber" && hasSubCases ? "head" : row;
  return FIELDS.filter((f) => f.module === module && f.cell === cell && f.scope === scope);
}

/** Names one cell on screen, so that an empty one can be pointed out. */
export const cellId = (module: string, subCaseId: string | null | undefined, cell: string) =>
  `${module}/${subCaseId ?? ""}/${cell}`;

/** How the editor groups its list of all fields: by the forms, under their titles. */
export const FIELD_GROUPS: { title: string; fields: Field[]; subCases?: boolean }[] = [
  { title: MODULE_TITLES.ersattning, fields: FIELDS.filter((f) => f.module === "ersattning" && f.scope === "main") },
  {
    title: "Underärende, försening",
    subCases: true,
    fields: FIELDS.filter((f) => f.module === "ersattning" && (f.scope === "sub" || f.scope === "head")),
  },
  { title: MODULE_TITLES.merkostnader, fields: FIELDS.filter((f) => f.module === "merkostnader" && f.scope === "main") },
  {
    title: "Underärende, merkostnader",
    subCases: true,
    fields: FIELDS.filter((f) => f.module === "merkostnader" && (f.scope === "sub" || f.scope === "head")),
  },
  { title: MODULE_TITLES.ticket, fields: FIELDS.filter((f) => f.module === "ticket") },
  { title: MODULE_TITLES.notes, fields: FIELDS.filter((f) => f.module === "notes") },
  { title: "Övrigt", fields: FIELDS.filter((f) => f.module === "me") },
];

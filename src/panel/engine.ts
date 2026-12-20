// Turns a text with @fields into what is copied, opened or sent.
//
// There is one rule and no syntax for it: a line that uses an underärende's
// fields is written once per underärende. With no underärenden it is written
// once, from the huvudärende, so one button serves both. A line with
// @Huvudärende on it only makes sense next to underärenden and is left out
// when there are none.
//
// Texts from before the @fields ({ersattning.decision}, loops, if/else) still
// run, through the old engine, until somebody edits and saves them.

import type { FormData } from "../types";
import { buildStringFromTemplate } from "../utils";
import {
  ALL_NAMES,
  FIELDS,
  cellId,
  fieldNamed,
  isCaseModule,
  subCasesOf,
  type CaseModuleId,
  type Field,
} from "./fields";

export interface FillContext {
  forms: FormData;
  userName: string;
  /** Set when a button was pressed on one underärende: only that one is written. */
  sub?: { module: CaseModuleId; id: string };
}

export interface Part {
  text: string;
  kind: "text" | "value" | "gap";
}

export interface Filled {
  lines: Part[][];
  /** The lines as plain text, with nothing where a field is empty. */
  text: string;
  /** Names of the fields that were empty, each once. */
  gaps: string[];
  /** The cells those fields live in, as `cellId`s. */
  gapCells: string[];
  /** Whether any line uses an underärende's fields. */
  usesSubCases: boolean;
}

export interface Segment {
  text: string;
  /** Set when the segment is a field, @ included in the text. */
  field?: Field;
}

// Longest first, so @Avgångsstation is never read as a shorter name; and not
// inside a word, so "@Beslutet" stays text.
const NAMES = [...ALL_NAMES].sort((a, b) => b.length - a.length);
const FIELD_PATTERN = `@(${NAMES.join("|")})(?![\\p{L}\\p{N}])`;

export function tokenize(text: string): Segment[] {
  const segments: Segment[] = [];
  let at = 0;
  for (const match of text.matchAll(new RegExp(FIELD_PATTERN, "gu"))) {
    if (match.index > at) segments.push({ text: text.slice(at, match.index) });
    segments.push({ text: match[0], field: fieldNamed(match[1]) });
    at = match.index + match[0].length;
  }
  if (at < text.length) segments.push({ text: text.slice(at) });
  return segments;
}

/** The text with every field under the name it has today, for opening an older one. */
export const withCurrentNames = (text: string) =>
  tokenize(text).map((s) => (s.field ? `@${s.field.name}` : s.text)).join("");

export const hasFields = (text: string) => new RegExp(FIELD_PATTERN, "u").test(text);

/** The field that ends exactly at `caret`, for deleting it in one keystroke. */
export function fieldEndingAt(text: string, caret: number): string | null {
  const match = text.slice(0, caret).match(new RegExp(`${FIELD_PATTERN}$`, "u"));
  return match ? match[0] : null;
}

const today = () => new Date().toLocaleDateString("sv-SE");

interface Source {
  row: unknown;
  subId: string | null;
}

/** Reads as empty everywhere, so that what cannot be answered is reported as missing. */
const NOTHING: Source = { row: {}, subId: null };

/** Where a field reads from, given the underärende its line is being written for. */
function sourceOf(field: Field, ctx: FillContext, current: Source | null, module: string): Source {
  if (field.scope === "sub" && isCaseModule(field.module)) {
    if (current && field.module === module) return current;
    // The other case module's underärenden, on a line written for this one's.
    // One is clear enough; which of several was meant is anybody's guess.
    const others = subCasesOf(ctx.forms, field.module);
    if (others.length > 1) return NOTHING;
    if (others.length === 1) return { row: others[0], subId: others[0].id ?? null };
  }
  return { row: ctx.forms[field.module as keyof FormData], subId: null };
}

function valueOf(field: Field, ctx: FillContext, source: Source): string {
  if (field.module === "me") return field.cell === "today" ? today() : ctx.userName.trim();
  return field.read(source.row as never).trim();
}

export const fill = (text: string, ctx: FillContext): Filled =>
  isLegacy(text) ? fillLegacy(text, ctx) : fillFields(text, ctx);

function fillFields(text: string, ctx: FillContext): Filled {
  const lines: Part[][] = [];
  const gaps = new Set<string>();
  const gapCells = new Set<string>();
  let usesSubCases = false;

  for (const line of text.split("\n")) {
    const segments = tokenize(line);
    const fields = segments.flatMap((s) => (s.field ? [s.field] : []));
    const headless = fields.some(
      (f) => f.scope === "head" && subCasesOf(ctx.forms, f.module as CaseModuleId).length === 0
    );
    if (headless) continue;

    const module = fields.find((f) => f.scope === "sub")?.module as CaseModuleId | undefined;
    let sources: (Source | null)[] = [null];
    if (module) {
      usesSubCases = true;
      const all = subCasesOf(ctx.forms, module).map((row) => ({ row, subId: row.id ?? null }));
      if (ctx.sub?.module === module) {
        sources = [all.find((s) => s.subId === ctx.sub!.id) ?? NOTHING];
      } else {
        sources = all.length > 0 ? all : [{ row: ctx.forms[module], subId: null }];
      }
    }

    for (const current of sources) {
      lines.push(
        segments.map((segment): Part => {
          if (!segment.field) return { text: segment.text, kind: "text" };
          const source = sourceOf(segment.field, ctx, current, module ?? "");
          const value = valueOf(segment.field, ctx, source);
          if (value) return { text: value, kind: "value" };
          gaps.add(segment.field.name);
          gapCells.add(cellId(segment.field.module, source.subId, segment.field.cell));
          return { text: segment.field.name, kind: "gap" };
        })
      );
    }
  }

  return {
    lines,
    text: lines.map((parts) => parts.filter((p) => p.kind !== "gap").map((p) => p.text).join("")).join("\n"),
    gaps: [...gaps],
    gapCells: [...gapCells],
    usesSubCases,
  };
}

// --- suggestions --------------------------------------------------------------

export interface Suggestion {
  /** The text as it stands, such as 421. */
  value: string;
  /** The field it could be, such as Tågnummer. */
  field: string;
  /** Longer values in the same text that contain this one, and are not it. */
  inside?: string[];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * The value on its own: 421 in "tag/421?", never in 14210. Nothing may follow
 * that would run into the field put in its place: "50%25" has to stay.
 */
const standalone = (value: string) => {
  const before = /^[\p{L}\p{N}]/u.test(value) ? "(?<![\\p{L}\\p{N}])" : "";
  return `${before}${escape(value)}(?![\\p{L}\\p{N}])`;
};

/**
 * Values in the text that are in the forms right now, so that a pasted link or
 * an old log can be turned into a button by swapping them for fields. The
 * huvudärende wins over an underärende with the same value, and a longer value
 * over a shorter one inside it.
 */
export function suggest(text: string, ctx: FillContext): Suggestion[] {
  if (isLegacy(text)) return [];
  let rest = tokenize(text).map((s) => (s.field ? "\u0000" : s.text)).join("");
  const candidates: Suggestion[] = [];
  const add = (field: Field, row: unknown) => {
    if (field.cell === "today") return;
    const value = valueOf(field, ctx, { row, subId: null });
    if (value.length > 2 && !candidates.some((c) => c.value === value)) candidates.push({ value, field: field.name });
  };
  for (const field of FIELDS) {
    if (field.scope === "main" || field.scope === "me") add(field, ctx.forms[field.module as keyof FormData]);
  }
  for (const field of FIELDS) {
    if (field.scope !== "sub") continue;
    for (const row of subCasesOf(ctx.forms, field.module as CaseModuleId)) add(field, row);
  }
  candidates.sort((a, b) => b.value.length - a.value.length);
  const found: Suggestion[] = [];
  for (const candidate of candidates) {
    const without = rest.replace(new RegExp(standalone(candidate.value), "gu"), "\u0000");
    if (without === rest) continue;
    rest = without;
    const inside = found.map((f) => f.value).filter((value) => value.includes(candidate.value));
    found.push(inside.length > 0 ? { ...candidate, inside } : candidate);
  }
  return found;
}

export function applySuggestion(text: string, { value, field, inside = [] }: Suggestion): string {
  // The longer values are matched first and put back as they were.
  const pattern = new RegExp([...inside, value].map(standalone).join("|"), "gu");
  return tokenize(text)
    .map((s) => (s.field ? s.text : s.text.replace(pattern, (hit) => (hit === value ? `@${field}` : hit))))
    .join("");
}

// --- texts from before the @fields ----------------------------------------------

const OLD_ROOTS = "ersattning|merkostnader|ticket|notes|templates|underarende|subcase|loop";
const OLD_KEYS =
  "caseNumbers?|decision|trainNumber|departureDate(?:WithTime)?|departureStation|arrivalStation|delay|producer|category|compensation";
const LEGACY = new RegExp(`\\{\\{[#/]|\\{(?:(?:${OLD_ROOTS})\\.[a-zA-Z0-9_.]+|${OLD_KEYS})\\}`);
export const isLegacy = (text: string) => LEGACY.test(text);

function fillLegacy(text: string, ctx: FillContext): Filled {
  const row = ctx.sub && subCasesOf(ctx.forms, ctx.sub.module).find((s) => s.id === ctx.sub!.id);
  const out = buildStringFromTemplate(text, ctx.forms, row ?? null, ctx.sub?.module);
  // An old text that somebody has added an @field to still gets it filled in.
  return hasFields(out) ? fillFields(out, ctx) : {
    lines: out.split("\n").map((line) => [{ text: line, kind: "text" }]),
    text: out,
    gaps: [],
    gapCells: [],
    usesSubCases: /underarende\.|subcase\.|#loop_/.test(text),
  };
}

const nameFor = (module: string, scope: string, cell: string, time = false): string | null => {
  if (cell === "departureDateWithTime") {
    const [date, clock] = [nameFor(module, scope, "departureDate"), nameFor(module, scope, "departureDate", true)];
    return date && clock ? `${date} @${clock}` : null;
  }
  const found = FIELDS.filter((f) => f.module === module && f.scope === scope && f.cell === cell);
  return found[time ? 1 : 0]?.name ?? null;
};

/**
 * Forms with a different value in every field, so that no two texts can look
 * alike by accident, and with none, one and two underärenden.
 */
function probes(): FormData[] {
  const evf = (n: string) => ({
    caseNumber: `nr${n}`, decision: `beslut${n}`, trainNumber: `tag${n}`, departureDate: `2030-01-0${n}T0${n}:00`,
    departureStation: `fran${n}`, arrivalStation: `till${n}`, delay: `sen${n}`, producer: `prod${n}`,
  });
  const mk = (n: string) => ({ caseNumber: `mknr${n}`, category: `kat${n}`, decision: `mkbeslut${n}`, compensation: `kr${n}` });
  return [0, 1, 2].map((count) => ({
    ersattning: { ...evf("1"), subCases: ["2", "3"].slice(0, count).map((n) => ({ ...evf(n), id: n })) },
    merkostnader: { ...mk("1"), subCases: ["2", "3"].slice(0, count).map((n) => ({ ...mk(n), id: n })) },
    ticket: { bookingNumber: "bok", cardNumber: "kort", cost: "best" },
    templates: { selectedTemplate: "", templateContent: "" },
    notes: { bookingNumber: "notbok", newBookingNumber: "nybok", extraNote: "extra", notesContent: "anteckning" },
  }));
}

/** Blank lines at either end come from where the old tags stood, not from the text. */
const trimLines = (s: string) => s.replace(/^\s*\n|\n\s*$/g, "").trim();

function sameResult(before: string, after: string, module: string | undefined, onSubCase: boolean): boolean {
  return probes().every((forms) => {
    const contexts: FillContext[] =
      onSubCase && module && isCaseModule(module)
        ? subCasesOf(forms, module).map((row) => ({ forms, userName: "", sub: { module, id: row.id! } }))
        : [{ forms, userName: "" }];
    return contexts.every((ctx) => trimLines(fill(before, ctx).text) === trimLines(fill(after, ctx).text));
  });
}

/**
 * An old text in @fields. If/else keeps its "has underärenden" half, because a
 * line of underärende fields already falls back to the huvudärende.
 *
 * That is a guess at what the text meant, so it is checked: `complete` is true
 * only when old and new give the same result with none, one and two
 * underärenden. Otherwise the old text should stay; it still runs.
 *
 * @param onSubCase the button sits on the underärenden rather than in the header
 */
export function convertLegacy(text: string, module?: string, onSubCase = false): { text: string; complete: boolean } {
  const swap = (key: string, loop: string | null, inBranch: boolean): string => {
    const parts = key.split(".");
    const cell = parts[parts.length - 1];
    let name: string | null = null;
    if (parts[0] === "underarende" && parts.length === 3) name = nameFor(parts[1], "sub", cell);
    else if (parts[0] === "loop" && parts.length === 3) name = nameFor(parts[1], "sub", cell);
    else if (parts[0] === "subcase") name = nameFor(loop ?? module ?? "", "sub", cell);
    else if (parts.length === 1) name = loop || onSubCase ? nameFor(loop ?? module ?? "", "sub", cell) : null;
    else if (parts.length === 2) {
      name = inBranch && cell === "caseNumber" ? nameFor(parts[0], "head", cell) : nameFor(parts[0], "main", cell);
    }
    return name ? `@${name}` : `{${key}}`;
  };
  const trim = (s: string) => s.replace(/^\n+|\n+$/g, "");
  const keys = (s: string, loop: string | null, inBranch: boolean) =>
    s.replace(/\{([a-zA-Z0-9_.]+)\}/g, (_, key: string) => swap(key, loop, inBranch));
  const block = (s: string, inBranch: boolean): string =>
    s
      .split(/(\{\{#loop_(?:ersattning|merkostnader)\}\}[\s\S]*?\{\{\/loop\}\})/)
      .map((piece) => {
        const loop = piece.match(/^\{\{#loop_(ersattning|merkostnader)\}\}([\s\S]*?)\{\{\/loop\}\}$/);
        return loop ? keys(trim(loop[2]), loop[1], inBranch) : keys(piece, null, inBranch);
      })
      .join("");

  const out = text
    .split(/(\{\{#if_has_\w+\}\}[\s\S]*?\{\{\/if\}\})/)
    .map((piece) => {
      const branch = piece.match(/^\{\{#if_has_\w+\}\}([\s\S]*?)(?:\{\{else\}\}[\s\S]*?)?\{\{\/if\}\}$/);
      return branch ? block(trim(branch[1]), true) : block(piece, false);
    })
    .join("");
  return { text: out, complete: !isLegacy(out) && sameResult(text, out, module, onSubCase) };
}

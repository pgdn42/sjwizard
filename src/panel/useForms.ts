// What is typed in the forms, and what Siebel fills in.

import { useEffect, useRef, useState } from "react";
import type { ErsattningData, FormData, MerkostnadData } from "../types";
import { isCaseModule, subCasesOf, type CaseModuleId, type FormModuleId } from "./fields";
import { emptyForms as blankForms } from "./demoForms";
import type { Platform } from "./ports";

const FORMS_KEY = "sjwizard:forms";

/** Now as "2026-12-19T08:10", in local time. */
const now = () => {
  const date = new Date();
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
};

/** Today as "2026-12-19", in local time. */
export const today = () => now().split("T")[0];

/** In the extension Siebel fills in what is not the usual. */
const usualForms = (): FormData => ({
  ersattning: {
    caseNumber: "",
    decision: "AVSLAG",
    trainNumber: "",
    departureDate: now(),
    departureStation: "",
    arrivalStation: "",
    delay: "",
    producer: "",
    subCases: [],
  },
  ticket: { bookingNumber: "", cardNumber: "", cost: "" },
  merkostnader: { caseNumber: "", category: "Mat", decision: "Godkänd", compensation: "", subCases: [] },
  templates: { selectedTemplate: "", templateContent: "" },
  notes: { bookingNumber: "", newBookingNumber: "", extraNote: "", notesContent: "" },
});

/**
 * On the web nothing does, so there a decision nobody made would be copied as if
 * somebody had. Left empty it is pointed out as missing. The date is today's in
 * both, but a time would be made up.
 */
const emptyForms = (kind: Platform["kind"]): FormData => {
  if (kind !== "web") return usualForms();
  const blank = blankForms();
  return { ...blank, ersattning: { ...blank.ersattning, departureDate: today() } };
};

/** Nothing but the date has been filled in, so there is no case that it could belong to. */
const isUntouched = ({ ersattning }: FormData, kind: Platform["kind"]): boolean => {
  const plain = (form: FormData["ersattning"]) => JSON.stringify({ ...form, departureDate: "" });
  return plain(ersattning) === plain(emptyForms(kind).ersattning);
};

/** The stored forms over empty ones, so that a section missing from them is still there. */
function storedForms(): FormData {
  const empty = emptyForms("web");
  try {
    const stored = JSON.parse(sessionStorage.getItem(FORMS_KEY) ?? "{}") as Partial<FormData> | null;
    const ersattning = { ...empty.ersattning, ...stored?.ersattning };
    const merkostnader = { ...empty.merkostnader, ...stored?.merkostnader };
    return {
      ersattning: { ...ersattning, subCases: Array.isArray(ersattning.subCases) ? ersattning.subCases : [] },
      ticket: { ...empty.ticket, ...stored?.ticket },
      merkostnader: { ...merkostnader, subCases: Array.isArray(merkostnader.subCases) ? merkostnader.subCases : [] },
      templates: { ...empty.templates, ...stored?.templates },
      notes: { ...empty.notes, ...stored?.notes },
    };
  } catch {
    return empty;
  }
}

type SubCase = ErsattningData | MerkostnadData;

// Split and joined by the same string, so that any text survives being typed.
const NUMBERS = ", ";

/** What a cell holds, as it is typed there. */
export function cellValue(row: object, cell: string): string {
  const { caseNumbers } = row as { caseNumbers?: string[] };
  if (cell === "caseNumber" && caseNumbers?.length) return caseNumbers.join(NUMBERS);
  return String((row as Record<string, unknown>)[cell] ?? "");
}

function withCell(sub: SubCase, cell: string, value: string): SubCase {
  if (cell === "caseNumber" && "caseNumbers" in sub) return { ...sub, caseNumbers: value.split(NUMBERS) };
  return { ...sub, [cell]: value };
}

const withSubCases = (forms: FormData, module: CaseModuleId, subCases: SubCase[]): FormData =>
  ({ ...forms, [module]: { ...forms[module], subCases } });

type Undo = () => void;

export interface FormsApi {
  forms: FormData;
  /** Absent where there is no Siebel. */
  siebel?: { on: boolean; toggle: () => void };
  /** `subId` is null for the form itself. */
  edit(module: FormModuleId, subId: string | null, cell: string, value: string): void;
  clear(module?: FormModuleId): Undo;
  removeSubCase(module: CaseModuleId, id: string): Undo;
}

export function useForms(platform: Platform): FormsApi {
  const keeps = platform.kind === "web";
  const [forms, setForms] = useState(() => (keeps ? storedForms() : emptyForms(platform.kind)));

  const [siebelOn, setSiebelOn] = useState(false);

  /** The dates that were filled in here, and not by anybody. */
  const ownDates = useRef(new Set([forms.ersattning.departureDate]));
  useEffect(() => {
    // A panel left open over midnight, or a tab brought back, has yesterday's.
    const renew = () => {
      if (document.visibilityState === "hidden") return;
      const { ersattning } = emptyForms(platform.kind);
      ownDates.current.add(ersattning.departureDate);
      setForms((prev) => {
        const { departureDate } = prev.ersattning;
        const isOld = ownDates.current.has(departureDate) && departureDate.split("T")[0] !== today();
        return isOld && isUntouched(prev, platform.kind) ? { ...prev, ersattning } : prev;
      });
    };
    renew();
    document.addEventListener("visibilitychange", renew);
    window.addEventListener("focus", renew);
    return () => {
      document.removeEventListener("visibilitychange", renew);
      window.removeEventListener("focus", renew);
    };
  }, [platform]);

  useEffect(() => platform.siebel?.listen((update) => setForms(update)), [platform]);

  useEffect(() => {
    if (!keeps) return;
    try {
      sessionStorage.setItem(FORMS_KEY, JSON.stringify(forms));
    } catch {
      // Full or blocked storage: the forms then last as long as the page.
    }
  }, [keeps, forms]);

  return {
    forms,
    siebel: platform.siebel && {
      on: siebelOn,
      toggle: () => {
        platform.siebel?.setEnabled(!siebelOn);
        setSiebelOn(!siebelOn);
      },
    },
    edit: (module, subId, cell, value) =>
      setForms((prev) => {
        if (subId === null) return { ...prev, [module]: { ...prev[module], [cell]: value } };
        if (!isCaseModule(module)) return prev;
        return withSubCases(
          prev,
          module,
          subCasesOf(prev, module).map((sub) => (sub.id === subId ? withCell(sub, cell, value) : sub))
        );
      }),
    clear: (module) => {
      const before = forms;
      const empty = emptyForms(platform.kind);
      ownDates.current.add(empty.ersattning.departureDate);
      setForms((prev) => (module ? { ...prev, [module]: empty[module] } : empty));
      return () => setForms((prev) => (module ? { ...prev, [module]: before[module] } : before));
    },
    removeSubCase: (module, id) => {
      const at = subCasesOf(forms, module).findIndex((sub) => sub.id === id);
      const removed = subCasesOf(forms, module)[at];
      setForms((prev) => withSubCases(prev, module, subCasesOf(prev, module).filter((sub) => sub.id !== id)));
      return () =>
        setForms((prev) => {
          const subCases = subCasesOf(prev, module);
          // Siebel may have reported the same one again in the meantime.
          if (!removed || subCases.some((sub) => sub.id === id)) return prev;
          return withSubCases(prev, module, [...subCases.slice(0, at), removed, ...subCases.slice(at)]);
        });
    },
  };
}

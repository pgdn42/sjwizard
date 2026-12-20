// What the editor works on, and the way in and out of it: from a saved button or
// template to a draft, and from a draft to what is saved.

import type { CustomButton } from "../types";
import { parseTriggers } from "../utils/triggerParse";
import { convertLegacy, fill, isLegacy, tokenize, withCurrentNames, type FillContext } from "./engine";
import { fieldNamed, subCasesOf, type CaseModuleId, type Field } from "./fields";
import type { ButtonRef, EditTarget, PanelTemplate, TemplateDraft } from "./ports";

/** A button has one text, a template a Swedish and an English one. */
export type AreaId = "text" | "SE" | "EN";

export interface Area {
  id: AreaId;
  name: string;
  text: string;
  /** As typed; the list is made on save, so a comma does not reshape it under the caret. */
  triggers: string;
}

export const BUTTON_ICONS = ["CopyIcon", "CopyCheckIcon", "CopyCrossIcon"] as const;
export type ButtonIcon = (typeof BUTTON_ICONS)[number];

export interface Draft {
  areas: Area[];
  // Buttons only.
  type: CustomButton["type"];
  displayType: CustomButton["displayType"];
  icon: ButtonIcon;
  showMain: boolean;
  showSub: boolean;
  // Templates only.
  isPublic: boolean;
  completeWhole: boolean;
}

const BLANK: Omit<Draft, "areas"> = {
  type: "copy",
  displayType: "text",
  icon: "CopyIcon",
  showMain: true,
  showSub: false,
  isPublic: false,
  completeWhole: false,
};

const openText = (text: string | undefined, module?: string, onSubCase = false): string => {
  const old = text ?? "";
  const converted = isLegacy(old) ? convertLegacy(old, module, onSubCase) : null;
  return withCurrentNames(converted?.complete ? converted.text : old);
};

// Older documents can lack any of these, whatever the type says.
const openTriggers = (list: unknown): string => (Array.isArray(list) ? list.join(", ") : "");

export function openDraft(target: EditTarget): Draft {
  if (target.type === "template") {
    const { template } = target;
    return {
      ...BLANK,
      areas: [
        {
          id: "SE",
          name: template?.labelSE ?? "",
          text: openText(template?.contentSE),
          triggers: openTriggers(template?.triggersSE),
        },
        {
          id: "EN",
          name: template?.labelEN ?? "",
          text: openText(template?.contentEN),
          triggers: openTriggers(template?.triggersEN),
        },
      ],
      isPublic: template?.visibility === "public",
      completeWhole: template?.completeWhole ?? false,
    };
  }

  const { module, ref } = target;
  const button = ref?.button;
  const inSubList = ref?.list.endsWith("_sub") ?? false;
  const showMain = button?.showMain ?? !inSubList;
  const showSub = button?.showSub ?? inSubList;
  const text = openText(button?.template, module, inSubList && button?.showMain !== true);
  return {
    ...BLANK,
    areas: [{ id: "text", name: button?.label ?? "", text, triggers: "" }],
    type: button?.type ?? BLANK.type,
    displayType: button?.displayType ?? BLANK.displayType,
    icon: BUTTON_ICONS.find((icon) => icon === button?.icon) ?? BLANK.icon,
    // A button shown nowhere could never be found again.
    showMain: showMain || (!showSub && !inSubList),
    showSub: showSub || (!showMain && inSubList),
  };
}

/** A name for a text that was not given one. */
export function firstWords(text: string): string {
  const plain = tokenize(text)
    .map((s) => s.field?.name ?? s.text)
    .join("")
    .trim()
    .replace(/^https?:\/\/(www\.)?/, "");
  const words = plain.split(/\s+/);
  const fits = [3, 2].map((n) => words.slice(0, n).join(" ")).find((name) => name.length <= 24);
  return (fits ?? words[0].slice(0, 24)).replace(/[\s.,:;/–-]+$/, "");
}

export interface Problem {
  area: AreaId;
  message: string;
}

/**
 * Why the draft cannot be saved, or null. One language may be wholly empty, but
 * in a chat template not half of it: a name without a text would be a template
 * that does nothing, and its triggers would never fire. The other list has old
 * ones like that, which must stay possible to edit.
 */
export function problemOf({ areas }: Draft, isChat: boolean, withTriggers: boolean): Problem | null {
  if (areas.every((a) => !a.text.trim())) return { area: areas[0].id, message: "Skriv en text först." };
  if (!isChat) return null;
  const half = areas.find(
    (a) => !a.text.trim() && (a.name.trim() || (withTriggers && parseTriggers(a.triggers).length > 0))
  );
  if (!half) return null;
  return { area: half.id, message: half.id === "EN" ? "Skriv den engelska texten också." : "Skriv den svenska texten också." };
}

export function toButton(draft: Draft, ref: ButtonRef | null): CustomButton {
  const [{ name, text }] = draft.areas;
  return {
    id: ref?.button.id || `btn-${crypto.randomUUID()}`,
    label: name.trim() || firstWords(text),
    icon: draft.icon,
    type: draft.type,
    displayType: draft.displayType,
    template: text,
    showMain: draft.showMain,
    showSub: draft.showSub,
  };
}

export function toTemplate(
  draft: Draft,
  { kind, template }: Extract<EditTarget, { type: "template" }>
): TemplateDraft {
  const [se, en] = draft.areas;
  const name = (own: Area, other: Area) =>
    own.name.trim() || (own.text.trim() ? other.name.trim() || firstWords(own.text) : "");

  // Everything the old one says about itself comes along, known here or not.
  const rest: Partial<PanelTemplate> = { ...template };
  delete rest.id;
  return {
    ...rest,
    ownerId: template?.ownerId ?? "",
    visibility: draft.isPublic ? "public" : "private",
    labelSE: name(se, en),
    contentSE: se.text,
    labelEN: name(en, se),
    contentEN: en.text,
    ...(kind === "chat" && {
      triggersSE: parseTriggers(se.triggers),
      triggersEN: parseTriggers(en.triggers),
      completeWhole: draft.completeWhole,
    }),
  };
}

// --- a field's name while it is being typed -----------------------------------------

/**
 * The fields with `typed` somewhere in what the form or the text calls them. The
 * groups stay together, those with a field that starts with it first.
 */
export function fieldsMatching(fields: Field[], typed: string): Field[] {
  const wanted = typed.toLowerCase();
  const place = (f: Field) => {
    const places = [f.label, f.name].map((n) => n.toLowerCase().indexOf(wanted)).filter((at) => at >= 0);
    return places.length > 0 ? Math.min(...places) : -1;
  };
  const groupOf = (f: Field) => `${f.module}/${f.scope === "head" ? "sub" : f.scope}`;
  const found = fields.filter((f) => place(f) >= 0);
  const starts = (group: string) => found.some((f) => groupOf(f) === group && place(f) === 0);
  const groups = [...new Set(found.map(groupOf))];
  return [...groups.filter(starts), ...groups.filter((g) => !starts(g))].flatMap((group) => {
    const own = found.filter((f) => groupOf(f) === group);
    return [...own.filter((f) => place(f) === 0), ...own.filter((f) => place(f) > 0)];
  });
}

/** The @name being typed just before the caret, and where its @ is. */
export function halfTyped(text: string, caret: number, fields: Field[]): { at: number; name: string } | null {
  const name = text.slice(0, caret).match(/@([^@\n]*)$/)?.[1];
  if (name === undefined || fieldNamed(name) || name.startsWith(" ")) return null;
  // Some names have a space in them. Any other text past a space is just text.
  const couldBe = fieldsMatching(fields, name).length > 0 || /^[\p{L}\p{N}-]*$/u.test(name);
  return couldBe ? { at: caret - name.length - 1, name } : null;
}

/** What a field stands for right now, on one line. Empty when it has no value. */
export const currentValue = (field: Field, ctx: FillContext): string =>
  (fill(`@${field.name}`, ctx).lines[0] ?? [])
    .filter((part) => part.kind === "value")
    .map((part) => part.text.replace(/\s+/g, " "))
    .join("");

// --- the example with two underärenden ------------------------------------------------

const EXAMPLES = {
  ersattning: {
    caseNumber: "1-58214410",
    subCases: [
      {
        id: "exempel-1",
        caseNumbers: ["1-58214415"],
        decision: "100%",
        trainNumber: "538",
        departureDate: "2026-12-19T16:27",
        departureStation: "Göteborg C",
        arrivalStation: "Stockholm C",
        delay: "134",
        producer: "",
      },
      {
        id: "exempel-2",
        caseNumbers: ["1-58214418"],
        decision: "50%",
        trainNumber: "612",
        departureDate: "2026-12-20T07:05",
        departureStation: "Stockholm C",
        arrivalStation: "Malmö C",
        delay: "68",
        producer: "",
      },
    ],
  },
  merkostnader: {
    caseNumber: "1-58230070",
    subCases: [
      { id: "exempel-1", caseNumber: "1-58230077", category: "Mat", decision: "Godkänd", compensation: "150" },
      { id: "exempel-2", caseNumber: "1-58230081", category: "Hotell", decision: "Avslag", compensation: "1200" },
    ],
  },
};

/**
 * The same forms with two made-up underärenden, or null when the text uses none
 * or there are real ones to show.
 */
export function withExamples(text: string, ctx: FillContext): FillContext | null {
  const used = tokenize(text).flatMap(({ field }) =>
    field && (field.scope === "sub" || field.scope === "head") ? [field.module] : []
  );
  const lacking = (module: CaseModuleId) => used.includes(module) && subCasesOf(ctx.forms, module).length === 0;
  const { ersattning, merkostnader } = ctx.forms;
  if (!lacking("ersattning") && !lacking("merkostnader")) return null;

  const forms = { ...ctx.forms };
  if (lacking("ersattning")) {
    forms.ersattning = {
      ...ersattning,
      ...EXAMPLES.ersattning,
      caseNumber: ersattning.caseNumber || EXAMPLES.ersattning.caseNumber,
    };
  }
  if (lacking("merkostnader")) {
    forms.merkostnader = {
      ...merkostnader,
      ...EXAMPLES.merkostnader,
      caseNumber: merkostnader.caseNumber || EXAMPLES.merkostnader.caseNumber,
    };
  }
  return { forms, userName: ctx.userName };
}

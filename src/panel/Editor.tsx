import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "./dom";
import {
  applySuggestion,
  fieldEndingAt,
  fill,
  isLegacy,
  suggest,
  type FillContext,
  type Part,
  type Suggestion,
} from "./engine";
import { FIELD_GROUPS, FIELDS, MODULE_TITLES, isCaseModule, type Field } from "./fields";
import { FieldText } from "./FieldText";
import { Spotlight } from "./Guide";
import { Icon, type IconName } from "./icons";
import { GUIDE_STEPS, type EditorProps, type EditTarget } from "./ports";
import {
  BUTTON_ICONS,
  currentValue,
  fieldsMatching,
  halfTyped,
  openDraft,
  problemOf,
  toButton,
  toTemplate,
  withExamples,
  type Area,
  type AreaId,
  type ButtonIcon,
  type Draft,
} from "./editorDraft";
import "./editor.css";

const LOOKS: Record<ButtonIcon, { name: string; caption: string; icon: IconName }> = {
  CopyIcon: { name: "Ikon", caption: "Ikon", icon: "copy" },
  CopyCheckIcon: { name: "Ikon med bock", caption: "Bock", icon: "check" },
  CopyCrossIcon: { name: "Ikon med kryss", caption: "Kryss", icon: "cross" },
};

/** What the two languages' parts are called when the column is not seen. */
const LANGUAGES: Record<Exclude<AreaId, "text">, { heading: string; suffix: string }> = {
  SE: { heading: "Svenska", suffix: ", svenska" },
  EN: { heading: "Engelska", suffix: ", engelska" },
};

const stepOf = (target: (typeof GUIDE_STEPS)[number]["target"]) => GUIDE_STEPS.findIndex((s) => s.target === target);
const FIRST_STEP = stepOf("name");
const FORMS_STEP = stepOf("forms");
/** How long a field is shown arriving in the text before the guide goes on. */
const ARRIVAL_MS = 900;

/** Edits the way typing does, so that Ctrl+Z takes it back. React hears it as input. */
function replaceText(el: HTMLTextAreaElement, from: number, to: number, text: string) {
  el.focus({ preventScroll: true });
  el.setSelectionRange(from, to);
  if (typeof document.execCommand === "function" && document.execCommand(text ? "insertText" : "delete", false, text)) {
    return;
  }
  el.setRangeText(text, from, to, "end");
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

interface LabelledProps {
  label: string;
  htmlFor?: string;
  className?: string;
  children: ReactNode;
}

/** A part of the editor under its label. */
const Labelled = ({ label, htmlFor, className, children }: LabelledProps) => {
  const title = htmlFor ? (
    <label className="e-title" htmlFor={htmlFor}>
      {label}
    </label>
  ) : (
    <span className="e-title">{label}</span>
  );
  return (
    <div className={cx("e-part", className)}>
      {title}
      {children}
    </div>
  );
};

/** One of a few: pressed is the chosen one. */
function Choice<T extends string>(props: {
  label: string;
  value: T;
  options: { value: T; name: string; show?: ReactNode }[];
  className: string;
  onPick(value: T): void;
}) {
  return (
    <div className={props.className} role="group" aria-label={props.label}>
      {props.options.map(({ value, name, show = name }) => (
        <button
          key={value}
          type="button"
          aria-label={name}
          aria-pressed={value === props.value}
          onClick={() => props.onPick(value)}
        >
          {show}
        </button>
      ))}
    </div>
  );
}

function Check(props: { label: string; checked: boolean; disabled?: boolean; onChange(on: boolean): void }) {
  return (
    <label className="e-check">
      <input
        type="checkbox"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.checked)}
      />
      {props.label}
    </label>
  );
}

const PART_CLASS: Record<Part["kind"], string | undefined> = { text: undefined, value: "e-value", gap: "e-gap" };

const Lines = ({ lines }: { lines: Part[][] }) => (
  <div className="e-result">
    {lines.map((parts, i) => (
      <div key={i} className="e-line">
        {parts.map((part, j) => (
          <span key={j} className={PART_CLASS[part.kind]}>
            {part.text}
          </span>
        ))}
      </div>
    ))}
  </div>
);

function Result({ text, ctx, withSubCases }: { text: string; ctx: FillContext; withSubCases: boolean }) {
  const filled = text.trim() ? fill(text, ctx).lines : [];
  const example = withSubCases ? withExamples(text, ctx) : null;
  return (
    <Labelled label="Förhandsvisning" className="e-out">
      <div className="e-results" role="group" aria-label="Förhandsvisning" data-guide="result">
        {filled.length > 0 && <Lines lines={filled} />}
        {example && (
          <>
            <span className="e-title">Med 2 underärenden</span>
            <Lines lines={fill(text, example).lines} />
          </>
        )}
        {filled.length === 0 && !example && <div className="e-result e-nothing">Skriv en text för att se hur den blir</div>}
      </div>
    </Labelled>
  );
}

const keyOf = (target: EditTarget) =>
  target.type === "template"
    ? `${target.kind}/${target.template?.id ?? ""}`
    : `${target.module}/${target.ref ? `${target.ref.list}/${target.ref.button.id || target.ref.index}` : ""}`;

/** Another target is another editor, with nothing left over from the last one. */
export function Editor(props: EditorProps) {
  return <TargetEditor key={keyOf(props.target)} {...props} />;
}

function TargetEditor({
  target,
  ctx,
  platform,
  onFieldPicked,
  onScreen,
  guide,
  onGuideDone,
  onSaveButton,
  onSaveTemplate,
  onDelete,
  onClose,
}: EditorProps) {
  const [opened] = useState(() => openDraft(target));
  const [draft, setDraft] = useState<Draft>(opened);
  /** The text area last focused: where a clicked field goes. */
  const [active, setActive] = useState<AreaId>(opened.areas[0].id);
  const [caret, setCaret] = useState<number | null>(opened.areas[0].text.length);
  const [focused, setFocused] = useState(false);
  /** Where the @ stands whose menu was closed with Escape. */
  const [closedAt, setClosedAt] = useState<number | null>(null);
  /** The menu's chosen row, for as long as the same name is being typed. */
  const [choice, setChoice] = useState({ key: "", row: 0 });
  const [message, setMessage] = useState("");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(FIRST_STEP);
  const [guided, setGuided] = useState(false);
  /** Where the field stands that was picked in the guide. */
  const [arrived, setArrived] = useState<number | null>(null);
  const ids = useId();

  const inputs = useRef<Partial<Record<AreaId, HTMLTextAreaElement | null>>>({});
  // Two clicks within one tick both see `busy` as it was before them.
  const working = useRef(false);
  const alive = useRef(false);
  const guideEnded = useRef(false);

  const isExtension = platform.kind === "extension";
  const isButton = target.type === "button";
  const isLink = draft.type === "link";
  const isChat = target.type === "template" && target.kind === "chat";
  const hasPlaces = isButton && isExtension && isCaseModule(target.module);
  const hasTriggers = isChat && isExtension;
  const guiding = guide && !guided;

  // --- the fields on offer ---

  const isOwn = (fields: Field[]) => isButton && fields[0].module === target.module;
  const offered = FIELD_GROUPS.filter((g) => isExtension || !g.subCases);
  const groups = [...offered.filter((g) => isOwn(g.fields)), ...offered.filter((g) => !isOwn(g.fields))];
  const fields = groups.flatMap((g) => g.fields);
  const sourceOf = (field: Field) => groups.find((g) => g.fields.includes(field))?.title ?? "";

  /** The fields that have no cell of their own to click, or not always. */
  const extras = FIELDS.filter(
    (f) => f.module === "me" || (hasPlaces && f.scope === "head" && f.module === target.module)
  );

  const activeText = draft.areas.find((a) => a.id === active)!.text;
  const typed = caret === null ? null : halfTyped(activeText, caret, fields);
  const matches = typed && focused && !busy && typed.at !== closedAt ? fieldsMatching(fields, typed.name) : [];
  const choiceKey = `${active}/${typed?.at}/${typed?.name}`;
  const chosen = choice.key === choiceKey ? choice.row : 0;
  const menu = typed &&
    matches.length > 0 && {
      rows: matches.map((field) => ({ field, hint: currentValue(field, ctx), group: sourceOf(field) })),
      typed: typed.name,
      at: typed.at,
      chosen,
      onChoose: (row: number) => setChoice({ key: choiceKey, row }),
      onPick: (field: Field) => insert(field.name),
    };

  // --- editing ---

  const change = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setMessage("");
    setAsking(false);
  };
  const changeArea = (id: AreaId, patch: Partial<Area>) => {
    setDraft((d) => ({ ...d, areas: d.areas.map((a) => (a.id === id ? { ...a, ...patch } : a)) }));
    setMessage("");
    setAsking(false);
  };
  const changeText = (id: AreaId, text: string, at: number | null) => {
    changeArea(id, { text });
    setActive(id);
    setCaret(at);
    setClosedAt((was) => (at !== null && halfTyped(text, at, fields)?.at === was ? was : null));
  };
  const focusText = () => inputs.current[active]?.focus({ preventScroll: true });

  const insert = (name: string) => {
    const el = inputs.current[active];
    if (!el || working.current) return;
    const { value, selectionStart: start, selectionEnd: end } = el;
    const from = (start === end ? halfTyped(value, start, fields)?.at : undefined) ?? start;
    const spaced = (pattern: RegExp, side: string) => (!isLink && pattern.test(side) ? " " : "");
    const field = `${spaced(/[\p{L}\p{N}.,:;?!]$/u, value.slice(0, from))}@${name}`;
    // A field that ran into the next word would no longer be read as a field.
    replaceText(el, from, end, field + spaced(/^[\p{L}\p{N}]/u, value.slice(end)));
    el.setSelectionRange(from + field.length, from + field.length);
    if (guiding && step === FORMS_STEP) setArrived(from + field.indexOf("@"));
  };

  /** The menu of all fields, without having to know that @ opens it. */
  const openMenu = () => {
    const el = inputs.current[active];
    if (!el || working.current) return;
    setClosedAt(null);
    if (typed) el.focus({ preventScroll: true });
    else replaceText(el, el.selectionStart, el.selectionEnd, "@");
  };

  const latestInsert = useRef(insert);
  latestInsert.current = insert;
  useEffect(() => onFieldPicked((name) => latestInsert.current(name)), [onFieldPicked]);

  const apply = (id: AreaId, suggestion: Suggestion) => {
    const el = inputs.current[id];
    if (el && !working.current) replaceText(el, 0, el.value.length, applySuggestion(el.value, suggestion));
  };

  const onTextKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const { value, selectionStart: at, selectionEnd } = event.currentTarget;
    if (event.nativeEvent.isComposing || at !== selectionEnd) return;
    const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (menu && move) {
      event.preventDefault();
      menu.onChoose((chosen + move + matches.length) % matches.length);
    } else if (menu && (event.key === "Enter" || event.key === "Tab") && !event.shiftKey) {
      event.preventDefault();
      insert(matches[chosen].name);
    } else if (event.key === "Backspace" && !event.ctrlKey && !event.metaKey && !event.altKey && !busy) {
      const field = fieldEndingAt(value, at);
      if (!field) return;
      event.preventDefault();
      replaceText(event.currentTarget, at - field.length, at, "");
    }
  };

  // --- leaving ---

  const changed = JSON.stringify(draft) !== JSON.stringify(opened);
  // The browser asks before the page is left. What the guide put in is only practice.
  const warns = changed && !isExtension && !guide;
  useEffect(() => {
    if (!warns) return;
    const onLeave = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, [warns]);

  const close = () => {
    if (working.current) return;
    if (!changed) onClose();
    else setAsking(true);
  };
  const keepEditing = () => {
    setAsking(false);
    focusText();
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    if (arrived !== null) endGuide(false);
    else if (asking) keepEditing();
    else if (menu) setClosedAt(menu.at);
    else close();
  };

  const leaveAfter = async (work: () => Promise<void>, failed: string) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setMessage("");
    try {
      await work();
    } catch (error) {
      console.error(failed, error);
      setMessage(failed);
      return;
    } finally {
      working.current = false;
      setBusy(false);
    }
    // The panel may have taken the editor away itself by now.
    if (alive.current) onClose();
  };

  const save = () => {
    const problem = problemOf(draft, isChat, hasTriggers);
    if (problem) {
      setMessage(problem.message);
      inputs.current[problem.area]?.focus();
      return;
    }
    void leaveAfter(
      () =>
        target.type === "button"
          ? onSaveButton(toButton(draft, target.ref))
          : onSaveTemplate(toTemplate(draft, target)),
      "Det gick inte att spara. Försök igen."
    );
  };

  const endGuide = (finished: boolean) => {
    if (guideEnded.current) return;
    guideEnded.current = true;
    setGuided(true);
    setArrived(null);
    // After a finished one the panel goes on elsewhere.
    if (!finished) focusText();
    onGuideDone(finished);
  };
  const nextStep = () => (step < FORMS_STEP ? setStep(step + 1) : endGuide(true));

  const latestEnd = useRef(endGuide);
  latestEnd.current = endGuide;
  useEffect(() => {
    if (arrived === null) return;
    const timer = setTimeout(() => latestEnd.current(true), ARRIVAL_MS);
    return () => clearTimeout(timer);
  }, [arrived]);

  const [startsWithGuide] = useState(guide);
  useEffect(() => {
    alive.current = true;
    for (const el of Object.values(inputs.current)) el?.setSelectionRange(el.value.length, el.value.length);
    if (!startsWithGuide) inputs.current[opened.areas[0].id]?.focus({ preventScroll: true });
    return () => {
      alive.current = false;
    };
  }, [opened, startsWithGuide]);

  // --- markup ---

  const isNew = target.type === "button" ? !target.ref : !target.template;
  const title = `${isNew ? "Ny" : "Ändra"} ${isButton ? "knapp" : "mall"}`;

  const textPart = (area: Area, label: string, suffix: string) => {
    const suggestions = suggest(area.text, ctx);
    const id = `${ids}-text-${area.id}`;
    return (
      <Labelled label={label} htmlFor={id} className="e-writing">
        <FieldText
          ref={(el) => {
            inputs.current[area.id] = el;
          }}
          id={id}
          label={label + suffix}
          placeholder={onScreen?.size === 0 ? "Skriv @ för att lägga in ett fält" : "Skriv @ eller klicka ovan för att lägga in ett fält"}
          value={area.text}
          readOnly={busy}
          isTarget={!isButton && area.id === active}
          arrived={area.id === active ? arrived : null}
          menu={area.id === active && menu ? menu : null}
          onChange={(text, at) => changeText(area.id, text, at)}
          onCaret={(at) => area.id === active && setCaret(at)}
          onFocus={(e) => {
            setFocused(true);
            if (area.id === active) return;
            setActive(area.id);
            setCaret(e.target.selectionStart);
            setClosedAt(null);
          }}
          onBlur={() => setFocused(false)}
          onKeyDown={onTextKey}
        />
        {isLegacy(area.text) && <p className="e-note">Texten har ett äldre format. Den fungerar, men fält med @ går bara att använda om du skriver om den.</p>}
        {suggestions.length > 0 && (
          <div className="e-hits" role="group" aria-label="Förslag">
            <span className="e-title">Förslag</span>
            {suggestions.map((s) => (
              <button
                key={s.value}
                type="button"
                className="e-hit"
                title={`${s.value} → @${s.field}`}
                onClick={() => apply(area.id, s)}
              >
                {s.value} → @{s.field}
              </button>
            ))}
          </div>
        )}
      </Labelled>
    );
  };

  const inputPart = (area: Area, key: "name" | "triggers", label: string, suffix: string) => (
    <Labelled label={label} htmlFor={`${ids}-${key}-${area.id}`} className={`e-${key}`}>
      <input
        id={`${ids}-${key}-${area.id}`}
        className="e-box"
        aria-label={label + suffix}
        title={key === "triggers" ? "Skriv komma mellan dem" : undefined}
        value={area[key]}
        readOnly={busy}
        onChange={(e) => changeArea(area.id, { [key]: e.target.value })}
      />
    </Labelled>
  );

  const fieldLine = (
    <div className="e-fields" role="group" aria-label="Lägg in fält">
      {extras.map((field) => (
        <button
          key={field.name}
          type="button"
          className="e-chip"
          // The cursor stays in the text, where the field is going.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => insert(field.name)}
        >
          {field.label}
        </button>
      ))}
      <button
        type="button"
        className="e-chip is-menu"
        aria-haspopup="listbox"
        onMouseDown={(e) => e.preventDefault()}
        onClick={openMenu}
      >
        @ Alla fält
      </button>
    </div>
  );

  const result = (area: Area) => <Result text={area.text} ctx={ctx} withSubCases={isExtension} />;

  const [first] = draft.areas;
  // A link has the same icon whatever was chosen.
  const preview = (icon: IconName, caption: string) => (
    <>
      <Icon name={icon} size={13} />
      {caption}
    </>
  );
  const iconLooks: { value: ButtonIcon; name: string; show: ReactNode }[] = isLink
    ? [{ value: draft.icon, name: "Ikon", show: preview("link", "Ikon") }]
    : BUTTON_ICONS.map((value) => ({
        value,
        name: LOOKS[value].name,
        show: preview(LOOKS[value].icon, LOOKS[value].caption),
      }));

  return (
    <div className="e-editor" role="dialog" aria-label={title} tabIndex={-1} onKeyDown={onKey}>
      <div className="e-head">
        <span>{title}</span>
        <span className="e-where">{MODULE_TITLES[target.type === "button" ? target.module : target.kind]}</span>
      </div>
      {isButton ? (
        <div className="e-body is-button">
          <div className="e-row">
            {inputPart(first, "name", "Knappens namn", "")}
            <Labelled label="När du klickar">
              <Choice
                label="När du klickar"
                className="e-choice"
                value={draft.type}
                options={[
                  { value: "copy", name: "Kopiera texten" },
                  { value: "link", name: "Öppna länken" },
                ]}
                onPick={(type) => change({ type })}
              />
            </Labelled>
          </div>
          {textPart(first, isLink ? "Länk" : "Text", "")}
          {fieldLine}
          {result(first)}
          <div className="e-row">
            <Labelled label="Utseende">
              <Choice
                label="Utseende"
                className="e-choice"
                value={draft.displayType === "text" ? "text" : draft.icon}
                options={[...iconLooks, { value: "text", name: "Med namn", show: preview(isLink ? "link" : "copy", "Med namn") }]}
                onPick={(look) =>
                  change(look === "text" ? { displayType: "text" } : { displayType: "icon", icon: look })
                }
              />
            </Labelled>
            {hasPlaces && (
              <Labelled label="Visa på">
                <div className="e-places" role="group" aria-label="Visa på">
                  {/* The last one ticked cannot be unticked: a button has to be somewhere. */}
                  <Check
                    label="Huvudärende"
                    checked={draft.showMain}
                    disabled={!draft.showSub}
                    onChange={(showMain) => change({ showMain })}
                  />
                  <Check
                    label="Underärenden"
                    checked={draft.showSub}
                    disabled={!draft.showMain}
                    onChange={(showSub) => change({ showSub })}
                  />
                </div>
              </Labelled>
            )}
          </div>
        </div>
      ) : (
        <div className="e-body">
          {/* Both columns share their rows, so that the same parts stand side by side. */}
          <div className="e-two">
            {draft.areas.map((area) => {
              const { heading, suffix } = LANGUAGES[area.id === "EN" ? "EN" : "SE"];
              return (
                <div key={area.id} className="e-column" role="group" aria-label={heading}>
                  <div className="e-top">
                    <span className="e-heading">{heading}</span>
                    {inputPart(area, "name", "Mallens namn", suffix)}
                  </div>
                  {textPart(area, "Text", suffix)}
                  {result(area)}
                  {hasTriggers && inputPart(area, "triggers", "Triggers", suffix)}
                </div>
              );
            })}
            {fieldLine}
          </div>
          {/* In a browser of one there is nobody to share with. */}
          {isExtension && (
            <div className="e-checks">
              <Check label="Synlig för alla" checked={draft.isPublic} onChange={(isPublic) => change({ isPublic })} />
              {hasTriggers && (
                <Check
                  label="Tab fyller i hela mallen"
                  checked={draft.completeWhole}
                  onChange={(completeWhole) => change({ completeWhole })}
                />
              )}
            </div>
          )}
        </div>
      )}

      <div className="e-foot">
        {asking ? (
          <div className="e-actions" role="group" aria-label="Stänga utan att spara?">
            <span className="e-message">Du har inte sparat.</span>
            <button type="button" className="e-quiet" autoFocus onClick={keepEditing}>
              Fortsätt redigera
            </button>
            <button type="button" className="e-main" onClick={onClose}>
              Stäng ändå
            </button>
          </div>
        ) : (
          <div className="e-actions">
            {onDelete && (
              <button
                type="button"
                className="e-quiet e-remove"
                disabled={busy}
                onClick={() => void leaveAfter(onDelete, "Det gick inte att ta bort. Försök igen.")}
              >
                Ta bort
              </button>
            )}
            <span className="e-message" role="alert">
              {message}
            </span>
            <button type="button" className="e-quiet" disabled={busy} onClick={close}>
              Avbryt
            </button>
            <button type="button" className="e-main" disabled={busy} onClick={save}>
              Spara
            </button>
          </div>
        )}
      </div>

      {guiding && arrived === null && (
        <Spotlight step={step} onNext={nextStep} onSkip={() => endGuide(false)} />
      )}
    </div>
  );
}

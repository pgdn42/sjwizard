// A module of cells: the form itself, and for a case its underärenden below.

import { useRef, type MouseEvent, type ReactNode } from "react";
import type { FormData } from "../types";
import { iconOf, plainIconOf, showsOn } from "./buttons";
import { cx } from "./dom";
import type { FillContext } from "./engine";
import {
  APPROVALS,
  CATEGORIES,
  CELLS,
  DECISIONS,
  cellId,
  fieldsOfCell,
  isCaseModule,
  linesOf,
  subCasesOf,
  type Cell,
  type CellKind,
  type Field,
  type FormModuleId,
} from "./fields";
import { Icon } from "./icons";
import { ModuleFrame, Tool, type Entry, type LayoutActions } from "./ModuleFrame";
import type { ButtonRef } from "./ports";
import { buttonKey } from "./useActions";
import { cellValue, today } from "./useForms";

const ROW_HEIGHT = 33;
/** How far in an underärende starts. Its first column is that much narrower, so the rest line up. */
const INDENT = 14;
/** The last column of a case, where an underärende also has its buttons. */
const LAST_COLUMN = 106;
const LAST_COLUMN_MIN = 40;
const roomForButtons = (count: number) => 24 + 21 * count;

/** The date cell's two fields, which share the room of one label. */
const DATE_HALVES = ["Datum", "Tid"];

/** Where a click on a cell goes while the editor is open. */
export interface Picking {
  pick: (fieldName: string) => void;
  /** Show what an underärende looks like where there are none. */
  example: boolean;
}

interface FormModuleProps {
  entry: Entry & { id: FormModuleId };
  forms: FormData;
  actions: LayoutActions;
  full: boolean;
  guided: boolean;
  /** A list can be left without a choice, where nothing is chosen beforehand. */
  canBeEmpty: boolean;
  picking: Picking | null;
  buttons: ButtonRef[];
  marks: ReadonlySet<string>;
  flashed: string | null;
  onEdit: (subId: string | null, cell: string, value: string) => void;
  onPress: (ref: ButtonRef, sub?: FillContext["sub"]) => void;
  onClear: () => void;
  onRemoveSubCase: (id: string) => void;
  onEditButton: (ref: ButtonRef) => void;
  onNewButton: () => void;
}

export function FormModule(props: FormModuleProps) {
  const { entry, forms, picking, buttons, marks, flashed, onEdit, onPress } = props;
  const module = entry.id;
  const body = useRef<HTMLDivElement>(null);

  const subCases = isCaseModule(module) ? subCasesOf(forms, module) : [];
  const onMain = buttons.filter((b) => showsOn(b, "main"));
  const onSub = buttons.filter((b) => showsOn(b, "sub"));

  const mainCell = (cell: Cell) => {
    const isHead = cell.key === "caseNumber" && subCases.length > 0;
    return (
      <CellView
        key={cell.key}
        cell={cell}
        label={isHead ? "Huvudärende" : cell.label}
        showLabel
        flex={cell.flex}
        canBeEmpty={props.canBeEmpty}
        value={cellValue(forms[module], cell.key)}
        missing={marks.has(cellId(module, null, cell.key))}
        fields={fieldsOfCell(module, cell.key, "main", subCases.length > 0)}
        onPick={picking?.pick}
        onChange={(value) => onEdit(null, cell.key, value)}
      />
    );
  };
  // Cells keep their height; what is over goes to the text area where there is one.
  const areas = CELLS[module].filter((c) => c.kind === "area");
  const lines = linesOf(module);

  return (
    <ModuleFrame
      entry={entry}
      actions={props.actions}
      full={props.full}
      guided={props.guided}
      editing={picking !== null}
      buttons={buttons}
      onEditButton={props.onEditButton}
      onNewButton={props.onNewButton}
      rowHeight={ROW_HEIGHT}
      bodyRef={body}
      bodyClass={cx("p-form", areas.length > 0 && "has-area")}
      bar={<ButtonBar buttons={onMain} flashed={flashed} onPress={onPress} />}
      tools={<Tool icon="trash" name="Rensa" onClick={props.onClear} />}
    >
      {lines.map((cells) => (
        <div key={cells[0].key} className="p-cells">
          {cells.map(mainCell)}
        </div>
      ))}
      {areas.length > 0 && <div className="p-cells p-area">{areas.map(mainCell)}</div>}

      {isCaseModule(module) &&
        subCases.map((sub, index) => {
          const id = sub.id ?? null;
          const number = cellValue(sub, "caseNumber");
          return (
            <SubCase
              key={id ?? index}
              label={`Underärende ${number}`}
              lines={lines}
              cell={(cell) => (
                  <CellView
                    key={cell.key}
                    cell={cell}
                    label={nameOnSub(module, cell)}
                    flex={flexOnSub(module, cell, onSub.length)}
                    value={cellValue(sub, cell.key)}
                    missing={marks.has(cellId(module, id, cell.key))}
                    fields={fieldsOfCell(module, cell.key, "sub")}
                    onPick={picking?.pick}
                    onChange={(value) => id !== null && onEdit(id, cell.key, value)}
                  />
              )}
              end={
                <div className="p-sub-end" inert={picking !== null}>
                  {id !== null &&
                    onSub.map((ref) => {
                      const done = flashed === buttonKey(ref.button, id);
                      return (
                        <button
                          key={`${ref.list}/${ref.index}`}
                          type="button"
                          className={cx("p-mini", done && "is-done")}
                          aria-label={ref.button.label}
                          title={ref.button.label}
                          onClick={() => onPress(ref, { module, id })}
                        >
                          <Icon name={done ? "done" : iconOf(ref.button)} size={13} />
                        </button>
                      );
                    })}
                  <button
                    type="button"
                    className="p-mini is-dim"
                    aria-label="Ta bort underärendet"
                    title="Ta bort underärendet"
                    onClick={() => id !== null && props.onRemoveSubCase(id)}
                  >
                    <Icon name="close" size={12} />
                  </button>
                </div>
              }
            />
          );
        })}

      {isCaseModule(module) && subCases.length === 0 && picking?.example && (
        <SubCase
          label="Underärende"
          isExample
          lines={lines}
          cell={(cell) => (
            <div key={cell.key} className="p-cell" style={{ flex: flexOnSub(module, cell, null) }}>
              {fieldsOfCell(module, cell.key, "sub").map((field, i) => (
                <PickTarget key={field.name} name={field.name} onPick={picking.pick}>
                  {cell.kind === "date" ? DATE_HALVES[i] : cell.label}
                </PickTarget>
              ))}
            </div>
          )}
        />
      )}
    </ModuleFrame>
  );
}

/** An underärende: the same lines as the form above it, further in. `end` closes the last one. */
function SubCase(props: {
  label: string;
  /** Names itself, since its cells hold their labels and no case. */
  isExample?: boolean;
  lines: Cell[][];
  cell: (cell: Cell) => ReactNode;
  end?: ReactNode;
}) {
  const { lines } = props;
  return (
    <div className={cx("p-sub", props.isExample && "is-example")} role="group" aria-label={props.label}>
      <div className="p-sub-lines">
        {props.isExample && <div className="p-sub-name">{props.label}</div>}
        {lines.map((cells, i) => (
          <div key={cells[0].key} className="p-cells">
            {cells.map(props.cell)}
            {i === lines.length - 1 && props.end}
          </div>
        ))}
      </div>
    </div>
  );
}

/** The custom buttons in a header. */
export function ButtonBar(props: {
  buttons: ButtonRef[];
  flashed: string | null;
  onPress: (ref: ButtonRef) => void;
}) {
  return (
    <div className="p-buttons">
      {props.buttons.map((ref) => {
        const { button } = ref;
        const done = props.flashed === buttonKey(button);
        const asText = button.displayType === "text";
        return (
          <button
            key={`${ref.list}/${ref.index}`}
            type="button"
            className={cx("p-button", asText && "is-text", done && "is-done")}
            aria-label={button.label}
            title={button.label}
            onClick={() => props.onPress(ref)}
          >
            <Icon name={done ? "done" : asText ? plainIconOf(button) : iconOf(button)} size={12} />
            {asText && button.label}
          </button>
        );
      })}
    </div>
  );
}

/** Unlabelled cells go by their field's name, which says that they are an underärende's. */
const nameOnSub = (module: FormModuleId, cell: Cell) => fieldsOfCell(module, cell.key, "sub")[0]?.name ?? cell.label;

/** A cell's share of an underärende's row; `buttons` is null on the example, which has none. */
function flexOnSub(module: FormModuleId, cell: Cell, buttons: number | null): string {
  const [grow, shrink, basis] = cell.flex.split(" ");
  if (linesOf(module).some(([first]) => first === cell)) return `${grow} ${shrink} calc(${basis} - ${INDENT}px)`;
  const isLast = cell === CELLS[module][CELLS[module].length - 1];
  if (!isLast || buttons === null) return cell.flex;
  return `0 0 ${Math.max(LAST_COLUMN_MIN, LAST_COLUMN - roomForButtons(buttons))}px`;
}

const CHOICES: Partial<Record<CellKind, string[]>> = {
  decision: DECISIONS,
  approval: APPROVALS,
  category: CATEGORIES,
};

interface CellViewProps {
  cell: Cell;
  label: string;
  showLabel?: boolean;
  flex: string;
  canBeEmpty?: boolean;
  value: string;
  missing: boolean;
  fields: Field[];
  /** Set while the editor is open: a click then inserts the field instead. */
  onPick?: (fieldName: string) => void;
  onChange: (value: string) => void;
}

/**
 * A click anywhere in a cell with a list or a date opens the list or the
 * calendar. Only the time, and the list or field itself, keep their own click.
 */
function openFromCell(e: MouseEvent<HTMLElement>) {
  const target = e.target as Element;
  if (target.closest("[data-own-click]")) return;
  const opener = e.currentTarget.querySelector<HTMLInputElement | HTMLSelectElement>("[data-opens]");
  if (!opener || (opener.tagName === "SELECT" && target === opener)) return;
  try {
    opener.showPicker?.();
  } catch {
    // Not where the browser allows it; the field still has the focus.
  }
}

function CellView({ cell, label, showLabel, flex, canBeEmpty, value, missing, fields, onPick, onChange }: CellViewProps) {
  const isDate = cell.kind === "date";
  const isChoice = CHOICES[cell.kind] !== undefined;
  // Two inputs cannot share one <label>; theirs are named one by one.
  const Wrapper = isDate ? "div" : "label";
  return (
    <Wrapper
      className={cx("p-cell", isDate && "is-date", isChoice && "is-choice", missing && "is-missing")}
      style={{ flex }}
      onClick={!onPick && (isDate || isChoice) ? openFromCell : undefined}
    >
      {showLabel && <span className="p-label">{label}</span>}
      {isDate ? (
        <DateInputs names={fields.map((f) => f.name)} value={value} calendar={showLabel} onChange={onChange} />
      ) : (
        <CellInput cell={cell} name={label} canBeEmpty={canBeEmpty} value={value} onChange={onChange} />
      )}
      {onPick && fields.map((f) => <PickTarget key={f.name} name={f.name} onPick={onPick} />)}
    </Wrapper>
  );
}

function CellInput(props: {
  cell: Cell;
  name: string;
  canBeEmpty?: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  const { cell, name, value } = props;
  const known = CHOICES[cell.kind];
  if (known) {
    const choices = props.canBeEmpty ? ["", ...known] : known;
    return (
      <select data-opens aria-label={name} value={value} onChange={(e) => props.onChange(e.target.value)}>
        {/* A value from Siebel outside the list must not look like the first one in it. */}
        {(choices.includes(value) ? choices : [value, ...choices]).map((choice) => (
          <option key={choice} value={choice}>
            {choice}
          </option>
        ))}
      </select>
    );
  }
  if (cell.kind === "area") {
    return <textarea aria-label={name} value={value} onChange={(e) => props.onChange(e.target.value)} />;
  }
  return (
    <input
      aria-label={name}
      inputMode={cell.kind === "number" ? "numeric" : undefined}
      value={value}
      onChange={(e) => props.onChange(e.target.value)}
    />
  );
}

/** One stored value, "2026-12-19T08:10", in two inputs. */
function DateInputs(props: {
  names: string[];
  value: string;
  /** Offer the browser's calendar; an underärende's row has no room for the button. */
  calendar?: boolean;
  onChange: (value: string) => void;
}) {
  const [date, time = ""] = props.value.split("T");
  const calendar = useRef<HTMLInputElement>(null);
  const set = (newDate: string, newTime: string) => props.onChange(newTime ? `${newDate}T${newTime}` : newDate);
  return (
    <span className="p-date">
      <input
        aria-label={props.names[0]}
        value={date}
        onChange={(e) => {
          const pasted = e.target.value.match(/^\s*(\d{4}-\d{2}-\d{2})[T ]+(\d{1,2}:\d{2})/);
          if (pasted) set(pasted[1], pasted[2]);
          else set(e.target.value.replaceAll("T", ""), time);
        }}
        // Emptied and left, it is today's again: a case always has a date.
        onBlur={() => props.calendar && !date.trim() && set(today(), time)}
      />
      <input
        data-own-click
        aria-label={props.names[1]}
        value={time.slice(0, 5)}
        onChange={(e) => set(date, e.target.value.replaceAll("T", ""))}
      />
      {props.calendar && (
        <>
          <button
            type="button"
            className="p-calendar"
            aria-label="Välj datum"
            title="Välj datum"
            data-own-click
            onClick={() => calendar.current?.showPicker?.()}
          >
            <Icon name="calendar" size={12} />
          </button>
        </>
      )}
      {/* Only its calendar is used; what it shows follows the computer's language. */}
      <input
        ref={calendar}
        data-opens
        type="date"
        className="p-calendar-source"
        tabIndex={-1}
        aria-hidden="true"
        value={/^\d{4}-\d{2}-\d{2}$/.test(date) ? date : ""}
        onChange={(e) => e.target.value && set(e.target.value, time)}
      />
    </span>
  );
}

function PickTarget(props: { name: string; onPick: (name: string) => void; children?: string }) {
  return (
    <button
      type="button"
      className="p-pick"
      aria-label={`@${props.name}`}
      title={`@${props.name}`}
      // The cursor stays in the text, where the field is going.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => props.onPick(props.name)}
    >
      {props.children}
    </button>
  );
}

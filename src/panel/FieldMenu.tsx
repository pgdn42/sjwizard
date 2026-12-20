import { Fragment, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { cx } from "./dom";
import { clamp, lookOf, rowId, useFollow } from "./follow";
import type { Field } from "./fields";

export interface MenuRow {
  field: Field;
  /** What it stands for right now. */
  hint: string;
  /** The form it is from. */
  group: string;
}

interface FieldMenuProps {
  id: string;
  rows: MenuRow[];
  /** What was typed after the @. */
  typed: string;
  chosen: number;
  /** The text area, and where on screen the @name in it is. */
  near: HTMLTextAreaElement;
  where: () => DOMRect;
  onChoose(index: number): void;
  onPick(field: Field): void;
}

/** As high as it gets. The side is chosen for a full menu, so that it stays there as it shrinks. */
const FULL_HEIGHT = 262;
const EDGE = 8;
const APART = 4;

const FieldName = ({ name, typed }: { name: string; typed: string }) => {
  const at = name.toLowerCase().indexOf(typed.toLowerCase());
  if (!typed || at < 0) return <span className="e-option-name">{name}</span>;
  return (
    <span className="e-option-name">
      {name.slice(0, at)}
      <b>{name.slice(at, at + typed.length)}</b>
      {name.slice(at + typed.length)}
    </span>
  );
};

/** The fields to choose from while an @name is typed. The keys are the text area's. */
export function FieldMenu({ id, rows, typed, chosen, near, where, onChoose, onPick }: FieldMenuProps) {
  const menu = useRef<HTMLDivElement>(null);

  const place = useFollow(() => {
    if (!menu.current) return null;
    const { innerWidth, innerHeight } = window;
    const { offsetWidth, offsetHeight } = menu.current;
    const { left, top, bottom } = where();
    const below = innerHeight - bottom;
    const above = below < FULL_HEIGHT + APART + EDGE && top > below;
    return {
      x: Math.round(clamp(left, EDGE, Math.max(EDGE, innerWidth - offsetWidth - EDGE))),
      y: Math.round(Math.max(EDGE, above ? top - APART - offsetHeight : bottom + APART)),
    };
  });

  useEffect(() => {
    // The first one's heading is above it, and has to be seen too.
    if (chosen === 0) menu.current?.scrollTo?.({ top: 0 });
    else document.getElementById(rowId(id, chosen))?.scrollIntoView?.({ block: "nearest" });
  }, [id, chosen, typed]);

  const { theme, font } = lookOf(near);
  // Outside the panel, where the editor's edges do not clip it.
  return createPortal(
    <div
      ref={menu}
      id={id}
      className="e-menu"
      role="listbox"
      aria-label="Fält"
      data-theme={theme}
      style={{ fontFamily: font, left: place?.x ?? EDGE, top: place?.y ?? EDGE }}
      // The text keeps the focus, and the caret with it.
      onMouseDown={(e) => e.preventDefault()}
    >
      {rows.map(({ field, hint, group }, i) => (
        <Fragment key={field.name}>
          {group !== rows[i - 1]?.group && (
            <div className="e-option-group" role="presentation">
              {group}
            </div>
          )}
          <div
            id={rowId(id, i)}
            className={cx("e-option", i === chosen && "is-chosen")}
            role="option"
            aria-label={`${field.label}, ${group}`}
            aria-selected={i === chosen}
            // Not on enter: the rows also move under a pointer that is still.
            onMouseMove={() => i !== chosen && onChoose(i)}
            onClick={() => onPick(field)}
          >
            <FieldName name={field.label} typed={typed} />
            <span className="e-option-hint">{hint}</span>
          </div>
        </Fragment>
      ))}
    </div>,
    document.body
  );
}

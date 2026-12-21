// What every module has around its content: the header that collapses and drags
// it, its "⋯" menu, and the lower edge that sets its height.

import {
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { ModuleLayout, ModuleSpan } from "../types";
import { iconOf } from "./buttons";
import { cx } from "./dom";
import { MODULE_TITLES, type ModuleId } from "./fields";
import { Icon, type IconName } from "./icons";
import { columnsOf } from "./layout";
import { Menu } from "./Menu";
import type { ButtonRef } from "./ports";

export type Entry = ModuleLayout & { id: ModuleId };

/** What a module can do to its place in the layout. */
export interface LayoutActions {
  change: (id: ModuleId, change: Partial<ModuleLayout>) => void;
  resetHeight: (id: ModuleId) => void;
  remove: (id: ModuleId) => void;
  move: (id: ModuleId, step: 1 | -1) => void;
  fullscreen: (id: ModuleId | null) => void;
  /** Its edge is being dragged, or no longer. */
  resizing: (id: ModuleId | null) => void;
}

const WIDTHS: { span: ModuleSpan; label: string; name: string }[] = [
  { span: "full", label: "Hel", name: "Hel" },
  { span: "1/2", label: "½", name: "Halv" },
  { span: "1/3", label: "⅓", name: "En tredjedel" },
  { span: "2/3", label: "⅔", name: "Två tredjedelar" },
];

export function Tool(props: {
  icon: IconName;
  name: string;
  /** Set for a switch, such as the autocomplete. */
  on?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={cx("p-tool", props.on && "is-on")}
      aria-label={props.name}
      aria-pressed={props.on}
      title={props.name}
      onClick={props.onClick}
    >
      <Icon name={props.icon} filled={props.on && props.icon === "spark"} />
    </button>
  );
}

interface ModuleFrameProps {
  entry: Entry;
  actions: LayoutActions;
  full: boolean;
  /** The editor is open: the header is out of use and the height stays as it is. */
  editing: boolean;
  /** The guide points at this one's "⋯". */
  guided?: boolean;
  /** Between the title and the tools: custom buttons, and the search field of a list. */
  bar?: ReactNode;
  tools?: ReactNode;
  /** The module's own buttons, for the menu. */
  buttons: ButtonRef[];
  onEditButton: (ref: ButtonRef) => void;
  onNewButton?: () => void;
  /** Opens a collapsed module this much, without changing the layout. */
  peekHeight?: number;
  /** Kept by a module without a height of its own, while its content changes. */
  heldHeight?: number;
  /** The height it can be squeezed to when the window is short. Absent: not at all. */
  minHeight?: number;
  /** The least its edge can be dragged to: one row. */
  rowHeight: number;
  bodyRef: RefObject<HTMLDivElement | null>;
  bodyClass: string;
  children: ReactNode;
}

export function ModuleFrame(props: ModuleFrameProps) {
  const { entry, actions, full, editing, bodyRef, peekHeight } = props;
  const { id, span = "full" } = entry;
  const title = MODULE_TITLES[id];
  const collapsed = Boolean(entry.isCollapsed) && !full;
  const open = !collapsed || peekHeight !== undefined;

  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled: editing || full });
  const [menuFrom, setMenuFrom] = useState<HTMLElement | null>(null);
  /** The height while its edge is being dragged; stored when that ends. */
  const [dragged, setDragged] = useState<number | null>(null);

  const saved = typeof entry.bodyHeight === "number" ? entry.bodyHeight : undefined;
  const height = peekHeight ?? dragged ?? saved ?? props.heldHeight;

  const style: CSSProperties = {
    gridColumn: `span ${columnsOf(span)}`,
    minHeight: open && height === undefined ? props.minHeight : undefined,
    // Translate only: the sorting also scales, which would squeeze the text.
    transform: CSS.Translate.toString(transform),
    transition,
  };

  const pick = (run: () => void) => () => {
    // The item goes away with the menu, and would take the focus with it.
    menuFrom?.focus();
    setMenuFrom(null);
    run();
  };

  return (
    <section
      ref={setNodeRef}
      aria-label={title}
      data-module={id}
      className={cx(
        "p-module",
        !open && "is-collapsed",
        full && "is-full",
        isDragging && "is-dragging"
      )}
      style={style}
    >
      <div className="p-head" inert={editing} {...listeners}>
        <button
          type="button"
          className="p-title"
          aria-expanded={!collapsed}
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
          onClick={() => !full && actions.change(id, { isCollapsed: !collapsed })}
          onKeyDown={(e) => {
            const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : null;
            if (!e.altKey || !step) return;
            e.preventDefault();
            actions.move(id, step);
          }}
        >
          {title}
        </button>
        {props.bar}
        <div className="p-tools">
          {props.tools}
          {full ? (
            <Tool icon="close" name="Stäng helskärm" onClick={() => actions.fullscreen(null)} />
          ) : (
            <button
              type="button"
              className="p-tool"
              data-opener="menu"
              data-guide={props.guided ? "edit-buttons" : undefined}
              aria-label={`${title}: knappar och layout`}
              title="Knappar och layout"
              aria-haspopup="menu"
              aria-expanded={menuFrom !== null}
              onClick={(e) => setMenuFrom(menuFrom ? null : e.currentTarget)}
            >
              <Icon name="dots" />
            </button>
          )}
        </div>
      </div>

      {open && (
        <div
          ref={bodyRef}
          className={cx("p-body", props.bodyClass)}
          style={height !== undefined && !full ? { flex: `1 0 ${height}px` } : undefined}
        >
          {props.children}
        </div>
      )}

      {!collapsed && !editing && !full && (
        <HeightHandle
          title={title}
          height={dragged ?? saved}
          min={props.rowHeight}
          measure={() => bodyRef.current?.offsetHeight ?? 0}
          onDrag={(now) => {
            setDragged(now);
            actions.resizing(now === null ? null : id);
          }}
          onSet={(bodyHeight) => actions.change(id, { bodyHeight })}
          onReset={() => saved !== undefined && actions.resetHeight(id)}
        />
      )}

      {menuFrom && (
        <Menu anchor={menuFrom} label={title} onClose={() => setMenuFrom(null)}>
          {props.buttons.map((ref) => (
            <button
              key={`${ref.list}/${ref.index}`}
              type="button"
              role="menuitem"
              className="p-item"
              onClick={pick(() => props.onEditButton(ref))}
            >
              <Icon name={iconOf(ref.button)} />
              <span className="p-item-name">{ref.button.label}</span>
              <span className="p-item-hint">Ändra</span>
            </button>
          ))}
          {props.onNewButton && (
            <button type="button" role="menuitem" className="p-item is-accent" onClick={pick(props.onNewButton)}>
              + Ny knapp
            </button>
          )}
          <div className="p-widths" role="group" aria-label="Bredd">
            <span className="p-item-name">Bredd</span>
            {WIDTHS.map((w) => (
              <button
                key={w.span}
                type="button"
                role="menuitemradio"
                aria-checked={w.span === span}
                aria-label={w.name}
                className={cx("p-width", w.span === span && "is-on")}
                onClick={pick(() => w.span !== span && actions.change(id, { span: w.span }))}
              >
                {w.label}
              </button>
            ))}
          </div>
          <button type="button" role="menuitem" className="p-item" onClick={pick(() => actions.fullscreen(id))}>
            Helskärm
          </button>
          <button type="button" role="menuitem" className="p-item is-warn" onClick={pick(() => actions.remove(id))}>
            Ta bort modul
          </button>
        </Menu>
      )}
    </section>
  );
}

const KEY_STEP = 8;

interface HeightHandleProps {
  title: string;
  /** Undefined while the content decides. */
  height: number | undefined;
  min: number;
  measure: () => number;
  onDrag: (height: number | null) => void;
  onSet: (height: number) => void;
  onReset: () => void;
}

function HeightHandle({ title, height, min, measure, onDrag, onSet, onReset }: HeightHandleProps) {
  const drag = useRef<{ from: number; start: number; height: number | null } | null>(null);
  const [measured, setMeasured] = useState<number | null>(null);
  const clamp = (h: number) => Math.max(min, Math.round(h));

  const onMove = (e: PointerEvent) => {
    const now = drag.current;
    if (!now || (now.height === null && e.clientY === now.from)) return;
    now.height = clamp(now.start + e.clientY - now.from);
    onDrag(now.height);
  };
  const end = (keep: boolean) => {
    const last = drag.current?.height ?? null;
    drag.current = null;
    if (last === null) return;
    if (keep) onSet(last);
    onDrag(null);
  };
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === "ArrowDown" ? KEY_STEP : e.key === "ArrowUp" ? -KEY_STEP : 0;
    if (step) onSet(clamp((height ?? measure()) + step));
    else if (e.key === "Delete") onReset();
    else return;
    e.preventDefault();
  };

  return (
    <div
      className="p-edge"
      role="separator"
      aria-orientation="horizontal"
      aria-label={`Höjd, ${title}`}
      aria-valuenow={height ?? measured ?? min}
      aria-valuemin={min}
      title="Dubbelklicka för att återställa höjden"
      tabIndex={0}
      onFocus={() => setMeasured(measure())}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        drag.current = { from: e.clientY, start: measure(), height: null };
      }}
      onPointerMove={onMove}
      onPointerUp={() => end(true)}
      onPointerCancel={() => end(false)}
      onDoubleClick={onReset}
      onKeyDown={onKey}
    />
  );
}

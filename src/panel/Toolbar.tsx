import { useEffect, useRef, useState } from "react";
import { cx } from "./dom";
import { MODULE_TITLES, type ModuleId } from "./fields";
import { Icon } from "./icons";
import { Menu } from "./Menu";
import type { Layout } from "./ports";

interface ToolbarProps {
  layouts: Layout[];
  activeLayoutId: string;
  onLayout: (id: string) => void;
  onRenameLayout: (id: string, name: string) => void;
  onAddLayout: (name: string) => void;
  /** Absent where there is no Siebel, and the same for the map. */
  siebel?: { on: boolean; toggle: () => void };
  onMap?: () => void;
  onClear: () => void;
  missing: ModuleId[];
  onAddModule: (id: ModuleId) => void;
  /** Absent while the settings stand beside the panel. */
  onSettings?: () => void;
  inert: boolean;
}

export function Toolbar(props: ToolbarProps) {
  const { siebel, onMap, missing } = props;
  const [addFrom, setAddFrom] = useState<HTMLElement | null>(null);

  return (
    <header className="p-toolbar" inert={props.inert}>
      <Layouts {...props} />
      <span className="p-space" />
      {siebel && (
        <button
          type="button"
          className="p-word"
          aria-pressed={siebel.on}
          title="Hämta från Siebel"
          onClick={siebel.toggle}
        >
          <span aria-hidden="true" className={cx("p-dot", siebel.on && "is-on")} />
          Siebel
        </button>
      )}
      {onMap && (
        <button type="button" className="p-word" title="Öppna tågkartan i ett nytt fönster" onClick={onMap}>
          <Icon name="map" size={13} />
          Karta
          <span className="p-away">
            <Icon name="link" size={10} />
          </span>
        </button>
      )}
      <button type="button" className="p-word" title="Rensa alla fält" onClick={props.onClear}>
        <Icon name="trash" size={13} />
        Rensa
      </button>
      {missing.length > 0 && (
        <button
          type="button"
          className="p-word is-accent"
          aria-haspopup="menu"
          aria-expanded={addFrom !== null}
          onClick={(e) => setAddFrom(addFrom ? null : e.currentTarget)}
        >
          + Modul
        </button>
      )}
      {props.onSettings && (
        <button
          type="button"
          className="p-tool"
          aria-label="Inställningar"
          title="Inställningar"
          onClick={props.onSettings}
        >
          <Icon name="settings" size={16} />
        </button>
      )}
      {addFrom && (
        <Menu anchor={addFrom} label="Lägg till modul" onClose={() => setAddFrom(null)}>
          {missing.map((id) => (
            <button
              key={id}
              type="button"
              role="menuitem"
              className="p-item"
              onClick={() => {
                addFrom.focus();
                setAddFrom(null);
                props.onAddModule(id);
              }}
            >
              {MODULE_TITLES[id]}
            </button>
          ))}
        </Menu>
      )}
    </header>
  );
}

/** The layouts by name, and a "+" that turns into the name of the next one. */
function Layouts(props: ToolbarProps) {
  const { layouts, activeLayoutId } = props;
  const [renaming, setRenaming] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const row = useRef<HTMLDivElement>(null);

  // With many of them the row scrolls, and the one in use may be out of sight.
  useEffect(() => {
    const active = row.current?.querySelector<HTMLElement>(".is-on");
    if (!row.current || !active) return;
    const { offsetLeft: left, offsetWidth: width } = active;
    const { scrollLeft, clientWidth } = row.current;
    if (left < scrollLeft) row.current.scrollLeft = left;
    else if (left + width > scrollLeft + clientWidth) row.current.scrollLeft = left + width - clientWidth;
  }, [activeLayoutId, layouts.length]);

  const rename = (id: string, name: string) => (
    <NameInput
      key={id}
      name={name}
      onDone={(next) => {
        setRenaming(null);
        if (next && next !== name) props.onRenameLayout(id, next);
      }}
    />
  );

  return (
    <>
      <div
        ref={row}
        className="p-layouts"
        onWheel={(e) => {
          e.currentTarget.scrollLeft += e.deltaY;
        }}
      >
        {layouts.map(({ id, name }) => {
          if (renaming === id) return rename(id, name);
          const toRename = { title: "Dubbelklicka för att byta namn", onDoubleClick: () => setRenaming(id) };
          // Nothing to choose between, so nothing that looks like a choice.
          if (layouts.length === 1) {
            return (
              <span key={id} className="p-only-layout" {...toRename}>
                {name}
              </span>
            );
          }
          return (
            <button
              key={id}
              type="button"
              className={cx("p-layout", id === activeLayoutId && "is-on")}
              aria-pressed={id === activeLayoutId}
              onClick={() => id !== activeLayoutId && props.onLayout(id)}
              {...toRename}
            >
              {name}
            </button>
          );
        })}
      </div>
      {adding ? (
        <NameInput
          name=""
          onDone={(name) => {
            setAdding(false);
            if (name) props.onAddLayout(name);
          }}
        />
      ) : (
        <button type="button" className="p-tool" aria-label="Ny layout" title="Ny layout" onClick={() => setAdding(true)}>
          <Icon name="plus" />
        </button>
      )}
    </>
  );
}

function NameInput({ name, onDone }: { name: string; onDone: (name: string | null) => void }) {
  const [value, setValue] = useState(name);
  // Enter and Escape take the input away, which can count as leaving it too.
  const done = useRef(false);
  const finish = (next: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(next);
  };
  return (
    <input
      autoFocus
      className="p-layout-name"
      aria-label="Layoutens namn"
      placeholder="Namn"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={() => finish(value.trim())}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(value.trim());
        if (e.key === "Escape") finish(null);
      }}
    />
  );
}

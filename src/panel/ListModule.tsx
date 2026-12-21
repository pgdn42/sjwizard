// A list of templates, Swedish left and English right, with its search field in
// the header. The search stays there when the module is collapsed.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  chatTemplateLabel,
  chatTemplateMatches,
  effectiveChatLang,
  hasChatLang,
  preferredChatLang,
  type ChatLang,
} from "../utils/chatTemplateSort";
import { cx } from "./dom";
import type { ListModuleId } from "./fields";
import { ButtonBar } from "./FormModule";
import { Icon } from "./icons";
import { ModuleFrame, Tool, type Entry, type LayoutActions } from "./ModuleFrame";
import type { ButtonRef, PanelTemplate, Platform, Toggle } from "./ports";
import { templateKey } from "./useActions";

const ROW_HEIGHT = 24;
const ROW_PITCH = ROW_HEIGHT + 1;
const rowsHeight = (rows: number) => Math.max(1, rows) * ROW_PITCH - 1;
/** The module's own lines and header, around its rows. */
const FRAME_HEIGHT = 28;
/** What a short window leaves of a list before the modules scroll instead. */
const LEAST_ROWS = 5;
/** What a collapsed module opens to when searched. */
const PEEK_ROWS = 2;

const NAMES: Record<ChatLang, string> = { SE: "svensk", EN: "engelsk" };
const contentOf = (t: PanelTemplate, lang: ChatLang) => (lang === "SE" ? t.contentSE : t.contentEN);

interface ListModuleProps {
  entry: Entry & { id: ListModuleId };
  actions: LayoutActions;
  full: boolean;
  platform: Platform;
  uid: string;
  /** The template whose pencil the guide points at. */
  guidedId?: string;
  /** In the order they are shown. Null until read. */
  templates: PanelTemplate[] | null;
  buttons: ButtonRef[];
  flashed: string | null;
  onPress: (ref: ButtonRef) => void;
  onUse: (template: PanelTemplate, lang: ChatLang, insert: boolean) => void;
  onEdit: (template: PanelTemplate | null) => void;
  onEditButton: (ref: ButtonRef) => void;
  /** Absent where the order is not the user's own. */
  onReorder?: (ids: string[]) => void;
}

export function ListModule(props: ListModuleProps) {
  const { entry, platform, templates, flashed, onReorder } = props;
  const isChat = entry.id === "chat";
  const body = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [heldHeight, setHeldHeight] = useState<number>();
  const [inserts, toggleInserts] = useInsertMode();
  const insert = isChat && inserts && platform.insertIntoChat !== undefined;

  // The selection follows the template's id: the list is read again whenever
  // anybody saves a public template, and that can shift the rows. The index is
  // for when the template itself is gone.
  const [selected, setSelected] = useState<{ id?: string; index: number }>({ index: 0 });
  const [chosenLang, setChosenLang] = useState<ChatLang>("SE");

  const all = useMemo(() => templates ?? [], [templates]);
  const shown = useMemo(() => all.filter((t) => chatTemplateMatches(t, query)), [all, query]);

  const idIndex = selected.id === undefined ? -1 : shown.findIndex((t) => t.id === selected.id);
  const active = idIndex >= 0 ? idIndex : Math.min(selected.index, Math.max(0, shown.length - 1));
  const activeTemplate: PanelTemplate | undefined = shown[active];
  // A row with one language answers in that one, whatever was chosen last.
  const activeLang = activeTemplate ? effectiveChatLang(activeTemplate, chosenLang) : chosenLang;

  const select = (index: number) => setSelected({ id: shown[index]?.id, index });

  const search = (value: string) => {
    // Fewer rows would otherwise make the module shorter, and everything around
    // the field being typed in move.
    if (!query) setHeldHeight(body.current?.offsetHeight || undefined);
    if (!value) setHeldHeight(undefined);
    setQuery(value);
    const first = all.find((t) => chatTemplateMatches(t, value));
    setSelected({ id: first?.id, index: 0 });
    setChosenLang(preferredChatLang(first, value));
  };

  const send = (template: PanelTemplate, lang: ChatLang) => {
    if (hasChatLang(template, lang)) props.onUse(template, lang, insert);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && query) {
      e.stopPropagation();
      search("");
      return;
    }
    if (!activeTemplate || e.altKey || e.ctrlKey || e.metaKey) return;
    switch (e.key) {
      case "ArrowDown":
        select(Math.min(active + 1, shown.length - 1));
        break;
      case "ArrowUp":
        select(Math.max(active - 1, 0));
        break;
      // Refused for a language the row does not have.
      case "ArrowRight":
        if (hasChatLang(activeTemplate, "EN")) setChosenLang("EN");
        break;
      case "ArrowLeft":
        if (hasChatLang(activeTemplate, "SE")) setChosenLang("SE");
        break;
      case "Enter":
        send(activeTemplate, activeLang);
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  // Only the list scrolls; scrollIntoView would move the modules too.
  useEffect(() => {
    const list = body.current;
    if (!list) return;
    const top = active * ROW_PITCH;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + ROW_HEIGHT > list.scrollTop + list.clientHeight) list.scrollTop = top + ROW_HEIGHT - list.clientHeight;
  }, [active, query]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  // With rows filtered away there is no telling where a dropped one belongs.
  const canReorder = onReorder !== undefined && query.trim() === "";
  const onDragEnd = ({ active: dragged, over }: DragEndEvent) => {
    if (!over || dragged.id === over.id) return;
    const ids = all.map((t) => t.id);
    const from = ids.indexOf(String(dragged.id));
    const to = ids.indexOf(String(over.id));
    if (from >= 0 && to >= 0) onReorder?.(arrayMove(ids, from, to));
  };

  const collapsed = Boolean(entry.isCollapsed) && !props.full;
  const actions: LayoutActions = {
    ...props.actions,
    change: (id, change) => {
      // Collapsing is for putting the list away, search and all.
      if (change.isCollapsed && query) search("");
      props.actions.change(id, change);
    },
  };

  return (
    <ModuleFrame
      entry={entry}
      actions={actions}
      full={props.full}
      editing={false}
      buttons={props.buttons}
      onEditButton={props.onEditButton}
      rowHeight={ROW_HEIGHT}
      minHeight={FRAME_HEIGHT + rowsHeight(Math.min(all.length, LEAST_ROWS))}
      peekHeight={collapsed && query ? rowsHeight(Math.min(shown.length, PEEK_ROWS)) : undefined}
      heldHeight={heldHeight}
      bodyRef={body}
      bodyClass="p-list"
      bar={
        <>
          <input
            className="p-search"
            aria-label="Sök"
            placeholder="Sök"
            value={query}
            onChange={(e) => search(e.target.value)}
            onKeyDown={onKeyDown}
            // Marking text in here is not dragging the module.
            onPointerDown={(e) => e.stopPropagation()}
          />
          {props.buttons.length > 0 && (
            <ButtonBar buttons={props.buttons} flashed={flashed} onPress={props.onPress} />
          )}
        </>
      }
      tools={
        <>
          {isChat && platform.insertIntoChat && (
            <Tool
              icon={inserts ? "send" : "copy"}
              name={inserts ? "Mallar skrivs in i chatten" : "Mallar kopieras"}
              on={inserts}
              onClick={toggleInserts}
            />
          )}
          {isChat && platform.autocomplete && <AutocompleteTool toggle={platform.autocomplete} />}
          {isChat && platform.openHistory && (
            <Tool icon="history" name="Chatthistorik" onClick={() => platform.openHistory?.()} />
          )}
          <Tool icon="plus" name="Ny mall" onClick={() => props.onEdit(null)} />
        </>
      }
    >
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={shown.map((t) => t.id)} strategy={verticalListSortingStrategy}>
          {shown.map((template, index) => (
            <TemplateRow key={template.id} id={template.id} canDrag={canReorder}>
              {(["SE", "EN"] as const).map((lang) => (
                <TemplateCell
                  key={lang}
                  template={template}
                  lang={lang}
                  wide={lang === "EN" && template.ownerId !== props.uid}
                  active={index === active && lang === activeLang}
                  done={flashed === templateKey(template.id, lang)}
                  onClick={() => {
                    select(index);
                    setChosenLang(lang);
                    send(template, lang);
                  }}
                />
              ))}
              {template.ownerId === props.uid && (
                <button
                  type="button"
                  className="p-edit"
                  data-opener={template.id}
                  data-guide={template.id === props.guidedId ? "edit-template" : undefined}
                  aria-label={`Ändra ${chatTemplateLabel(template, "SE")}`}
                  title="Ändra"
                  onClick={() => props.onEdit(template)}
                >
                  <Icon name="pencil" size={13} />
                </button>
              )}
            </TemplateRow>
          ))}
        </SortableContext>
      </DndContext>
      {templates !== null && shown.length === 0 && <div className="p-none">{query ? "Ingen mall matchar" : "Inga mallar än"}</div>}
    </ModuleFrame>
  );
}

function TemplateRow({ id, canDrag, children }: { id: string; canDrag: boolean; children: ReactNode }) {
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled: !canDrag });
  return (
    <div
      ref={setNodeRef}
      className={cx("p-row", isDragging && "is-dragging")}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      {...listeners}
    >
      {children}
    </div>
  );
}

function TemplateCell(props: {
  template: PanelTemplate;
  lang: ChatLang;
  /** Takes the pencil's place too, where there is none. */
  wide: boolean;
  active: boolean;
  done: boolean;
  onClick: () => void;
}) {
  const { template, lang } = props;
  if (!hasChatLang(template, lang)) {
    const missing = `Mallen har ingen ${NAMES[lang]} text`;
    return <button type="button" disabled className={cx("p-use", props.wide && "is-wide")} aria-label={missing} title={missing} />;
  }
  return (
    <button
      type="button"
      lang={lang === "EN" ? "en" : undefined}
      className={cx("p-use", props.wide && "is-wide", props.active && "is-active", props.done && "is-done")}
      title={contentOf(template, lang)}
      onClick={props.onClick}
    >
      {chatTemplateLabel(template, lang)}
    </button>
  );
}

// The same key as the old panel's, so the choice carries over.
const CLICK_MODE_KEY = "sjwizard-chat-click-mode";

function useInsertMode(): [boolean, () => void] {
  const [inserts, setInserts] = useState(() => {
    try {
      return localStorage.getItem(CLICK_MODE_KEY) === "insert";
    } catch {
      return false;
    }
  });
  const toggle = () => {
    setInserts(!inserts);
    try {
      localStorage.setItem(CLICK_MODE_KEY, inserts ? "copy" : "insert");
    } catch {
      // Then it lasts until the panel closes.
    }
  };
  return [inserts, toggle];
}

function AutocompleteTool({ toggle }: { toggle: Toggle }) {
  const [on, setOn] = useState(true);
  useEffect(() => {
    let current = true;
    toggle.get().then(
      (stored) => current && setOn(stored),
      () => {}
    );
    return () => {
      current = false;
    };
  }, [toggle]);
  return (
    <Tool
      icon="spark"
      name={on ? "Autocomplete på" : "Autocomplete av"}
      on={on}
      onClick={() => {
        setOn(!on);
        toggle.set(!on).catch(() => setOn(on));
      }}
    />
  );
}

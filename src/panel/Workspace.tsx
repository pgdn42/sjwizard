// The panel once everything is read: toolbar, modules, and the editor in place
// of the lists. One per session: another account starts with a fresh one.

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, rectSortingStrategy } from "@dnd-kit/sortable";
import type { CustomButton, ModuleLayout } from "../types";
import { buttonsOf, positionOf, withoutUndefined } from "./buttons";
import { cx, useWide } from "./dom";
import { Editor } from "./Editor";
import { tokenize, type FillContext } from "./engine";
import {
  ALL_MODULES,
  CELLS,
  LIST_MODULES,
  fieldsOfCell,
  isCaseModule,
  isFormModule,
  isListModule,
  subCasesOf,
  type FormModuleId,
  type ListModuleId,
  type ModuleId,
} from "./fields";
import { FormModule } from "./FormModule";
import { Spotlight } from "./Guide";
import { Icon } from "./icons";
import { rowsFor } from "./layout";
import { ListModule } from "./ListModule";
import type { Entry, LayoutActions } from "./ModuleFrame";
import {
  GUIDE_STEPS,
  type Backend,
  type ButtonRef,
  type EditTarget,
  type PanelTemplate,
  type Platform,
  type Session,
  type SettingsProps,
  type TemplateDraft,
} from "./ports";
import { Settings } from "./Settings";
import { Toolbar } from "./Toolbar";
import { useActions, type Done, type Note } from "./useActions";
import type { FormsApi } from "./useForms";
import type { useSettings } from "./useSettings";
import type { Templates } from "./useTemplates";

/** The guide's first step and its last are about the panel, the rest about the editor. */
const FIRST_STEP = 0;
const LAST_STEP = GUIDE_STEPS.length - 1;

const isKnown = (entry: ModuleLayout): entry is Entry => (ALL_MODULES as string[]).includes(entry.id);
const usesName = (t: PanelTemplate) =>
  [t.contentSE, t.contentEN].some((text) => tokenize(text ?? "").some((s) => s.field?.name === "Namn"));

const editorKey = (target: EditTarget) =>
  target.type === "button"
    ? `button/${target.module}/${target.ref ? `${target.ref.list}/${target.ref.button.id}` : "new"}`
    : `template/${target.kind}/${target.template?.id ?? "new"}`;

interface WorkspaceProps {
  backend: Backend;
  platform: Platform;
  session: Session;
  store: ReturnType<typeof useSettings>;
  templates: Templates;
  forms: FormsApi;
  ctx: FillContext;
  /** Between the toolbar and the modules: the reminder to sign in. */
  reminder: ReactNode;
  /** Nothing is moving and nothing lies over the panel: the guide can start. */
  settled: boolean;
  onSignIn: () => void;
}

export function Workspace(props: WorkspaceProps) {
  const { backend, platform, session, store, templates, ctx } = props;
  const { settings, layout, changeLayout } = store;
  const { forms, siebel, edit, clear, removeSubCase } = props.forms;
  const { uid } = session;

  const wide = useWide();
  const [editing, setEditing] = useState<{ target: EditTarget; guide: boolean } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fullId, setFullId] = useState<ModuleId | null>(null);
  /** The panel's own step of the guide, if it is at one. */
  const [guideStep, setGuideStep] = useState<number | null>(null);
  const [resizing, setResizing] = useState<ModuleId | null>(null);
  const [failureClosed, setFailureClosed] = useState(false);
  const side = useRef<HTMLElement>(null);
  const openSettings = () => {
    if (wide) side.current?.querySelector("input")?.focus();
    else setSettingsOpen(true);
  };
  const actions = useActions(ctx, platform, openSettings);

  const { saveFailed } = store;
  useEffect(() => {
    if (!saveFailed) setFailureClosed(false);
  }, [saveFailed]);

  // An Ångra runs later, and must then build on what is stored by that time.
  const latest = useRef({ store, templates });
  useEffect(() => {
    latest.current = { store, templates };
  });

  useEffect(() => {
    if (!fullId) return;
    const onKeyDown = (e: KeyboardEvent) => e.key === "Escape" && setFullId(null);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fullId]);

  // --- layout ---
  // Every change goes over the whole stored layout, so that modules this panel
  // does not know stay in it.

  const changeEntry = (id: ModuleId, change: (entry: ModuleLayout) => ModuleLayout) =>
    changeLayout((modules) => modules.map((m) => (m.id === id ? change(m) : m)));

  const layoutActions: LayoutActions = {
    change: (id, change) => changeEntry(id, (m) => ({ ...m, ...change })),
    resetHeight: (id) =>
      changeEntry(id, (m) => {
        const next = { ...m };
        delete next.bodyHeight;
        return next;
      }),
    remove: (id) => {
      setFullId(null);
      changeLayout((modules) => modules.filter((m) => m.id !== id));
    },
    move: (id, step) => {
      const shownIds = entries.map((m) => m.id);
      const other = shownIds[shownIds.indexOf(id) + step];
      if (other) swapTo(id, other);
    },
    fullscreen: setFullId,
    resizing: setResizing,
  };

  const swapTo = (id: string, other: string) =>
    changeLayout((modules) => {
      const from = modules.findIndex((m) => m.id === id);
      const to = modules.findIndex((m) => m.id === other);
      return from < 0 || to < 0 ? modules : arrayMove(modules, from, to);
    });

  const entries = layout.filter(isKnown);
  const formEntries = entries.filter((m) => isFormModule(m.id));

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    swapTo(String(active.id), String(over.id));
  };

  const removeLayout = (id: string) => {
    const name = store.layouts.find((l) => l.id === id)?.name ?? "";
    const undo = store.removeLayout(id);
    if (undo) actions.say(`${name} är borttagen`, undo);
  };

  // --- clearing, with a way back ---

  const clearForms = (module?: FormModuleId) => actions.say("Rensat", clear(module));

  // --- the editor ---

  const picked = useRef(new Set<(fieldName: string) => void>());
  const onFieldPicked = useCallback((handler: (fieldName: string) => void) => {
    picked.current.add(handler);
    return () => {
      picked.current.delete(handler);
    };
  }, []);

  // The button that opened the editor is gone while it is open, or is another
  // one when it comes back. Without this the keyboard starts over from the top.
  const lastEdited = useRef<EditTarget | null>(null);
  useEffect(() => {
    if (editing) {
      lastEdited.current = editing.target;
      return;
    }
    const target = lastEdited.current;
    lastEdited.current = null;
    if (!target || document.activeElement !== document.body) return;
    const id = target.type === "button" ? target.module : target.kind;
    const inModule = [...document.querySelectorAll<HTMLElement>(`[data-module="${id}"] [data-opener]`)];
    const own = target.type === "template" ? target.template?.id : undefined;
    (inModule.find((el) => el.dataset.opener === own) ?? inModule.find((el) => el.dataset.opener === "menu"))?.focus();
  }, [editing]);

  const openEditor = (target: EditTarget) => {
    setFullId(null);
    actions.clearMarks();
    setEditing({ target, guide: guideStep === FIRST_STEP });
    setGuideStep(null);
  };
  // An editor whose save took a while must not close the one opened since.
  const closeEditor = (target: EditTarget) => setEditing((now) => (now?.target === target ? null : now));

  const saveButton = (target: EditTarget & { type: "button" }, button: CustomButton) => {
    const clean = withoutUndefined(button);
    const { copyConfig } = latest.current.store.settings;
    const list = target.ref?.list ?? target.module;
    const buttons = copyConfig[list] ?? [];
    const at = target.ref ? positionOf(target.ref, buttons) : -1;
    const next =
      at >= 0
        ? buttons.map((b, i) => (i === at ? clean : b))
        : [...buttons, { ...clean, showMain: clean.showMain ?? true, showSub: clean.showSub ?? false }];
    store.saveButtons({ [list]: next });
  };

  const deleteButton = (ref: ButtonRef) => {
    const { list } = ref;
    const buttons = latest.current.store.settings.copyConfig[list] ?? [];
    const at = positionOf(ref, buttons);
    if (at >= 0) {
      const removed = buttons[at];
      store.saveButtons({ [list]: buttons.filter((_, i) => i !== at) });
      actions.say(`${removed.label} är borttagen`, () => {
        const now = latest.current.store;
        const left = now.settings.copyConfig[list] ?? [];
        now.saveButtons({ [list]: [...left.slice(0, at), removed, ...left.slice(at)] });
      });
    }
  };

  const saveTemplate = async (target: EditTarget & { type: "template" }, draft: TemplateDraft) => {
    const { kind, template } = target;
    // The editor does not know who is signed in.
    const clean = withoutUndefined({ ...draft, ownerId: template?.ownerId || uid });
    if (template) await backend.updateTemplate(kind, template.id, clean);
    else await backend.addTemplate(kind, clean);
  };

  const deleteTemplate = async (kind: ListModuleId, template: PanelTemplate) => {
    await backend.removeTemplate(kind, template.id);
    const { id, ...draft } = template;
    actions.say(`${template.labelSE || template.labelEN || "Mallen"} är borttagen`, () => {
      backend.addTemplate(kind, withoutUndefined(draft)).then(
        (newId) => {
          // It comes back under a new id, so the order has to learn that one.
          const now = latest.current.store;
          const order = now.settings.chatTemplateOrder ?? [];
          if (kind === "chat" && order.includes(id)) now.saveChatOrder(order.map((x) => (x === id ? newId : x)));
        },
        () => actions.fail("Det gick inte att ångra")
      );
    });
  };

  // --- the guide ---

  /** Where the first step is: a template of one's own whose pencil is on screen. */
  const openLists = entries.filter((m) => !m.isCollapsed).map((m) => m.id).join();
  const guided = useMemo(() => {
    const own = LIST_MODULES.filter((kind) => openLists.split(",").includes(kind)).flatMap((kind) =>
      (templates[kind] ?? []).filter((t) => t.ownerId === uid).map((template) => ({ kind, template }))
    );
    return own.find(({ template }) => usesName(template)) ?? own[0] ?? null;
  }, [openLists, templates, uid]);
  const guidedModule = (formEntries.find((m) => m.id === "ersattning") ?? formEntries[0])?.id;

  const startGuide = () => {
    setFullId(null);
    setGuideStep(guided ? FIRST_STEP : LAST_STEP);
  };
  const endGuide = () => {
    setGuideStep(null);
    if (!settings.guideSeen) store.savePreferences({ guideSeen: true });
  };
  const nextStep = () => {
    if (guideStep === FIRST_STEP && guided) openEditor({ type: "template", ...guided });
    else endGuide();
  };
  const replayGuide = () => {
    setSettingsOpen(false);
    // In a wide window the settings can be used while a text is being edited.
    if (editing) actions.fail("Spara eller avbryt det du redigerar först");
    else startGuide();
  };

  const guideStarted = useRef(false);
  const canGuide =
    props.settled && !settings.guideSeen && !editing && !settingsOpen && templates.chat !== null && templates.templates !== null;
  useEffect(() => {
    if (!canGuide || guideStarted.current) return;
    guideStarted.current = true;
    startGuide();
    // Only ever by itself the first time it can.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canGuide]);

  // Seen to the end or skipped in another window: then it is over here too, and
  // what it had put in the editor was only practice.
  const { guideSeen } = settings;
  useEffect(() => {
    if (!guideSeen) return;
    setGuideStep(null);
    setEditing((now) => (now?.guide ? null : now));
  }, [guideSeen]);

  const closeAfter = async (target: EditTarget, work: () => void | Promise<void>) => {
    await work();
    closeEditor(target);
  };
  const deletionOf = (target: EditTarget) => {
    if (target.type === "button") {
      const { ref } = target;
      return ref ? () => closeAfter(target, () => deleteButton(ref)) : undefined;
    }
    const { kind, template } = target;
    return template ? () => closeAfter(target, () => deleteTemplate(kind, template)) : undefined;
  };

  /** What can be clicked while `target` is edited, so that the editor need not list it again. */
  const fieldsOnScreen = (target: EditTarget): ReadonlySet<string> => {
    const names = formEntries
      .filter((m) => !m.isCollapsed || (target.type === "button" && target.module === m.id))
      .flatMap(({ id }) => {
        if (!isFormModule(id)) return [];
        const hasSubCases = isCaseModule(id) && subCasesOf(forms, id).length > 0;
        const showsSub = hasSubCases || (target.type === "button" && target.module === id && platform.kind === "extension");
        return CELLS[id].flatMap(({ key }) => [
          ...fieldsOfCell(id, key, "main", hasSubCases),
          ...(showsSub ? fieldsOfCell(id, key, "sub") : []),
        ]);
      });
    return new Set(names.map((f) => f.name));
  };

  const editorFor = ({ target, guide }: { target: EditTarget; guide: boolean }) => (
    <div className="p-editor">
      <Editor
        key={editorKey(target)}
        target={target}
        ctx={ctx}
        platform={platform}
        onFieldPicked={onFieldPicked}
        onScreen={fieldsOnScreen(target)}
        guide={guide}
        onGuideDone={(finished) => {
          if (finished) {
            // What was clicked into the text on the way was only practice.
            setEditing(null);
            setGuideStep(LAST_STEP);
          } else {
            setEditing((now) => now && { ...now, guide: false });
            endGuide();
          }
        }}
        onSaveButton={(button) => closeAfter(target, () => (target.type === "button" ? saveButton(target, button) : undefined))}
        onSaveTemplate={(draft) =>
          closeAfter(target, () => (target.type === "template" ? saveTemplate(target, draft) : undefined))
        }
        onDelete={deletionOf(target)}
        onClose={() => closeEditor(target)}
      />
    </div>
  );

  // --- the modules ---

  const picking = editing && {
    pick: (name: string) => picked.current.forEach((handler) => handler(name)),
    example: editing.target.type === "button" && platform.kind === "extension",
  };
  const editedModule = editing?.target.type === "button" ? editing.target.module : null;

  const renderModule = (entry: Entry) => {
    const { id } = entry;
    const shared = {
      actions: layoutActions,
      full: fullId === id,
      buttons: buttonsOf(settings.copyConfig, id),
      flashed: actions.flashed,
    };
    if (isListModule(id)) {
      return (
        <ListModule
          key={id}
          {...shared}
          entry={{ ...entry, id }}
          platform={platform}
          uid={uid}
          guidedId={guided?.kind === id ? guided.template.id : undefined}
          templates={templates[id]}
          onPress={(ref) => actions.press(ref.button)}
          onUse={(template, lang, insert) => void actions.send(template, lang, insert)}
          onEdit={(template) => openEditor({ type: "template", kind: id, template })}
          // Only left over from the old settings, which had buttons on these too.
          // The editor needs no more of `module` than that it is not a case.
          onEditButton={(ref) => openEditor({ type: "button", module: id as string as FormModuleId, ref })}
          onReorder={id === "chat" ? store.saveChatOrder : undefined}
        />
      );
    }
    if (!isFormModule(id)) return null;
    return (
      <FormModule
        key={id}
        {...shared}
        // The fields of the button being edited have to be there to click.
        entry={{ ...entry, id, isCollapsed: entry.isCollapsed && editedModule !== id }}
        guided={id === guidedModule}
        canBeEmpty={platform.kind === "web"}
        forms={forms}
        // The example is for the case whose button it is; another one would only take room.
        picking={picking && { ...picking, example: picking.example && editedModule === id }}
        marks={actions.marks}
        onEdit={(subId, cell, value) => {
          edit(id, subId, cell, value);
          actions.clearMarks();
        }}
        onPress={(ref, sub) => actions.press(ref.button, sub)}
        onClear={() => clearForms(id)}
        onRemoveSubCase={(subId) =>
          isCaseModule(id) && actions.say("Underärendet är borttaget", removeSubCase(id, subId))
        }
        onEditButton={(ref) => openEditor({ type: "button", module: id, ref })}
        onNewButton={() => openEditor({ type: "button", module: id, ref: null })}
      />
    );
  };

  const shownEntries = editing ? formEntries : entries;
  const rows = editing || resizing === "notes" ? undefined : rowsFor(shownEntries.filter((m) => m.id !== fullId));

  const settingsProps: Omit<SettingsProps, "embedded"> = {
    layouts: store.layouts,
    onRenameLayout: store.renameLayout,
    onRemoveLayout: store.layouts.length > 1 ? removeLayout : undefined,
    settings,
    session,
    platform,
    backend,
    templates: { chat: templates.chat ?? [], templates: templates.templates ?? [] },
    onChange: (patch) => store.savePreferences(withoutUndefined(patch)),
    onReplayGuide: replayGuide,
    onSignIn: props.onSignIn,
    onClose: () => setSettingsOpen(false),
  };

  const failure: Note | null =
    saveFailed && !failureClosed
      ? {
          text: "Ändringen gick inte att spara",
          bad: true,
          action: { label: "Stäng", run: () => setFailureClosed(true) },
        }
      : null;

  // The panel has the same place in here at every width, so that nothing in it
  // is lost when the window crosses the limit.
  return (
    <div className={cx("p-page", wide && "is-wide")}>
      {wide && (
        <aside ref={side} className="p-side">
          <p className="p-mark">SJ Wizard</p>
          <Settings {...settingsProps} embedded />
          {platform.kind === "web" && (
            <p className="p-store">Allt du skapar sparas bara i den här webbläsaren. Rensar du kakorna försvinner det.</p>
          )}
        </aside>
      )}
      <div
        className={cx("p-root", editing && "is-editing")}
        // The menu the last step points at is as good an ending as "Klar".
        onClickCapture={(e: MouseEvent) => {
          if (guideStep === LAST_STEP && (e.target as Element).closest('[data-guide="edit-buttons"]')) endGuide();
        }}
      >
        <Toolbar
          layouts={store.layouts}
          activeLayoutId={store.activeLayoutId}
          onLayout={store.switchLayout}
          onRenameLayout={store.renameLayout}
          onAddLayout={store.addLayout}
          siebel={siebel}
          onMap={platform.openMap && (() => platform.openMap?.())}
          onClear={() => clearForms()}
          missing={ALL_MODULES.filter((id) => !entries.some((m) => m.id === id))}
          onAddModule={(id) => changeLayout((modules) => [...modules, { id, isCollapsed: false }])}
          onSettings={wide ? undefined : openSettings}
          inert={editing !== null}
        />
        {props.reminder}
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <main
            className="p-modules"
            data-guide={editing ? "forms" : undefined}
            style={rows ? { gridTemplateRows: rows } : undefined}
          >
            <SortableContext items={shownEntries.map((m) => m.id)} strategy={rectSortingStrategy}>
              {shownEntries.map(renderModule)}
            </SortableContext>
          </main>
        </DndContext>
        {editing && editorFor(editing)}
        <Messages done={actions.done} note={actions.note ?? failure} />
      </div>
      {settingsOpen && !wide && <Settings {...settingsProps} embedded={false} />}
      {guideStep !== null && <Spotlight key={guideStep} step={guideStep} onNext={nextStep} onSkip={endGuide} />}
    </div>
  );
}

/** Over the bottom of the panel, where they come and go without moving anything. */
function Messages({ done, note }: { done: Done | null; note: Note | null }) {
  return (
    <div className="p-message" role="status">
      {done && (
        <div className="p-note is-done">
          <Icon name="done" size={15} />
          <span>{done.text}</span>
          <span className="p-detail">{done.detail}</span>
        </div>
      )}
      {note && (
        <div className={cx("p-note", note.bad && "is-bad")}>
          <span>{note.text}</span>
          {note.action && (
            <button type="button" onClick={note.action.run}>
              {note.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

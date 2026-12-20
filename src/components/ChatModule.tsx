import { useState, useMemo, useEffect, useRef } from "react";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { DragEndEvent } from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { ChatTemplateData, FormData, ModuleCopyConfig } from "../types";
import PencilIcon from "../assets/PencilIcon";
import CopyIcon from "../assets/copyIcon";
import SendIcon from "../assets/sendIcon";
import { ChatTemplateModal } from "./ChatTemplateModal";
import { DynamicButtonRow } from "./DynamicButtonRow";
import { MarqueeText } from "./MarqueeText";
import {
  sortChatTemplates,
  chatTemplateLabel,
  chatTemplateMatches,
  effectiveChatLang,
  hasChatLang,
  preferredChatLang,
  type ChatLang,
} from "../utils/chatTemplateSort";
import {
  getAutocompleteEnabled,
  setAutocompleteEnabled as persistAutocompleteEnabled,
} from "../sync/autocompleteBridge";

// --- SVG Components for Flags ---
const FlagSE = () => (
  <svg viewBox="0 0 16 10" className="flag-icon" xmlns="http://www.w3.org/2000/svg">
    <rect width="16" height="10" fill="#006aa7" />
    <rect width="2" height="10" x="5" fill="#fecc00" />
    <rect width="16" height="2" y="4" fill="#fecc00" />
  </svg>
);

const FlagGB = () => (
  <svg viewBox="0 0 60 30" className="flag-icon" xmlns="http://www.w3.org/2000/svg">
    <rect width="60" height="30" fill="#012169" />
    <path d="M0,0 L60,30 M60,0 L0,30" stroke="#fff" strokeWidth="6" />
    <path d="M0,0 L60,30 M60,0 L0,30" stroke="#C8102E" strokeWidth="4" />
    <path d="M30,0 v30 M0,15 h60" stroke="#fff" strokeWidth="10" />
    <path d="M30,0 v30 M0,15 h60" stroke="#C8102E" strokeWidth="6" />
  </svg>
);

type ClickMode = "copy" | "insert";
const CLICK_MODE_KEY = "sjwizard-chat-click-mode";

/**
 * The captured chat history lives on an extension page of its own, and an
 * extension page can only be opened through the tabs API - which is absent when
 * the panel is run as a plain browser tab in development. The button hides
 * itself there rather than offering a control that cannot do anything.
 */
function canOpenHistory(): boolean {
  if (typeof chrome === "undefined") return false;
  return (
    typeof chrome?.tabs?.create === "function" &&
    typeof chrome?.runtime?.getURL === "function"
  );
}

/**
 * Stands in for the button of a language the template has no text in. A
 * blank, clickable button that silently did nothing read as broken; this one
 * is disabled (the global button:disabled rule dims it) and says why. Only the
 * owner has the pencil, so only the owner is told to use it.
 */
function MissingLangButton({ lang, canEdit }: { lang: ChatLang; canEdit: boolean }) {
  const language = lang === "SE" ? "Swedish" : "English";
  const hint = canEdit
    ? `No ${language} version - edit the template to add one`
    : `No ${language} version`;
  return (
    <button
      className="chat-template-button chat-template-button-missing"
      disabled
      title={hint}
      aria-label={hint}
    >
      {lang === "SE" ? <FlagSE /> : <FlagGB />} <MarqueeText text="-" />
    </button>
  );
}

interface SortableChatRowProps {
  id: string;
  index: number;
  isSelected: boolean;
  dragDisabled: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}

function SortableChatRow({
  id,
  index,
  isSelected,
  dragDisabled,
  onSelect,
  children,
}: SortableChatRowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, disabled: dragDisabled });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
    zIndex: isDragging ? 5 : undefined,
    position: "relative",
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      data-index={index}
      className={`chat-template-row ${isSelected ? "selected-row" : ""}`}
      onClick={onSelect}
    >
      {!dragDisabled && (
        <span
          className="chat-row-drag-handle"
          title="Drag to reorder"
          {...attributes}
          {...listeners}
        >
          &#x22EE;&#x22EE;
        </span>
      )}
      {children}
    </div>
  );
}

interface ChatModuleProps {
  chatTemplates: ChatTemplateData[];
  userId: string;
  customButtons?: ModuleCopyConfig;
  formData: FormData;
  templateOrder?: string[];
  onOrderChange?: (order: string[]) => void;
}

export function ChatModule({
  chatTemplates,
  userId,
  customButtons = [],
  formData,
  templateOrder = [],
  onOrderChange,
}: ChatModuleProps) {
  const [searchText, setSearchText] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [templateToEdit, setTemplateToEdit] = useState<ChatTemplateData | null>(null);

  // --- Navigation State ---
  // The selection is remembered by template id as well as by index. The list
  // is rebuilt on every Firestore snapshot - any agent saving any public
  // template sends one - and a snapshot can shift rows; following the id keeps
  // the agent's row under the cursor. The index is the fallback when that
  // template is gone, clamped to the list so it never points past the end.
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [selectedLang, setSelectedLang] = useState<ChatLang>("SE");

  // --- Click Mode (copy to clipboard vs insert into CXone chat) ---
  const [clickMode, setClickMode] = useState<ClickMode>(() =>
    localStorage.getItem(CLICK_MODE_KEY) === "insert" ? "insert" : "copy"
  );

  const toggleClickMode = () => {
    const next: ClickMode = clickMode === "copy" ? "insert" : "copy";
    setClickMode(next);
    localStorage.setItem(CLICK_MODE_KEY, next);
  };

  // --- Autocomplete (CXone chat suggestions) on/off, persisted in chrome.storage ---
  const [autocompleteEnabled, setAutocompleteEnabled] = useState(true);

  useEffect(() => {
    let cancelled = false;
    getAutocompleteEnabled().then((enabled) => {
      if (!cancelled) setAutocompleteEnabled(enabled);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggleAutocomplete = () => {
    const next = !autocompleteEnabled;
    setAutocompleteEnabled(next);
    persistAutocompleteEnabled(next);
  };

  // Ref for auto-scrolling
  const listRef = useRef<HTMLDivElement>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 5,
      },
    })
  );

  // Apply the user's saved order; templates without a saved position go last,
  // alphabetically (matches the old default sorting).
  const orderedTemplates = useMemo(
    () => sortChatTemplates(chatTemplates, templateOrder),
    [chatTemplates, templateOrder]
  );

  // Filter: Matches if search text is in EITHER Swedish OR English label
  const filteredTemplates = useMemo(
    () => orderedTemplates.filter((t) => chatTemplateMatches(t, searchText)),
    [orderedTemplates, searchText]
  );

  const idIndex =
    selectedId === undefined
      ? -1
      : filteredTemplates.findIndex((t) => t.id === selectedId);
  const activeIndex =
    idIndex !== -1
      ? idIndex
      : Math.min(selectedIndex, Math.max(0, filteredTemplates.length - 1));
  const activeTemplate = filteredTemplates[activeIndex];
  // The language the selected row will actually use: a one-language row
  // answers in the language it has, whatever the agent last chose.
  const activeLang = activeTemplate
    ? effectiveChatLang(activeTemplate, selectedLang)
    : selectedLang;

  const selectRow = (index: number) => {
    setSelectedIndex(index);
    setSelectedId(filteredTemplates[index]?.id);
  };

  // Reordering while a search filter is active would be ambiguous
  const dragDisabled = searchText.trim().length > 0 || !onOrderChange;

  const handleRowDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const ids = orderedTemplates
      .map((t) => t.id)
      .filter((id): id is string => Boolean(id));
    const oldIndex = ids.indexOf(String(active.id));
    const newIndex = ids.indexOf(String(over.id));
    if (oldIndex === -1 || newIndex === -1) return;

    onOrderChange?.(arrayMove(ids, oldIndex, newIndex));
  };

  // --- Smart Selection Logic ---
  // A new search moves the selection to the first hit and picks its best
  // language. This runs from the input's change handler, not from an effect on
  // the filtered list: that list is a new array on every Firestore snapshot,
  // and an effect on it snapped the agent's arrowed-to row and language back
  // to the top whenever anyone saved a template.
  const handleSearchChange = (value: string) => {
    setSearchText(value);
    const firstMatch = orderedTemplates.find((t) =>
      chatTemplateMatches(t, value)
    );
    setSelectedIndex(0);
    setSelectedId(firstMatch?.id);
    setSelectedLang(preferredChatLang(firstMatch, value));
  };

  // Auto-scroll to selected item
  useEffect(() => {
    if (listRef.current) {
      const selectedElement = listRef.current.querySelector(
        `[data-index="${activeIndex}"]`
      );
      if (selectedElement) {
        selectedElement.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    }
  }, [activeIndex]);

  const insertIntoChat = (text: string) => {
    chrome.tabs.query({ url: "*://*.nicecxone.com/*" }, (tabs) => {
      const tab = tabs.find((t) => t.active) || tabs[0];
      if (!tab?.id) {
        console.warn(
          "SJ Wizard: No CXone Agent tab found. The text was copied to the clipboard instead."
        );
        return;
      }
      chrome.tabs.sendMessage(
        tab.id,
        { type: "INSERT_CHAT_TEXT", payload: text },
        (response) => {
          if (chrome.runtime.lastError || !response?.success) {
            console.warn(
              "SJ Wizard: Could not insert into the chat window. The text was copied to the clipboard instead."
            );
          }
        }
      );
    });
  };

  // Always copies to the clipboard; in insert mode it additionally types the
  // text into the CXone chat window (clipboard acts as fallback).
  const handleUseTemplate = (content: string) => {
    if (!content) return;
    navigator.clipboard.writeText(content);
    if (clickMode === "insert") {
      insertIntoChat(content);
    }
  };

  const handleEditClick = (e: React.MouseEvent, template: ChatTemplateData) => {
    e.stopPropagation();
    setTemplateToEdit(template);
    setIsModalOpen(true);
  };

  const handleAddNew = () => {
    setTemplateToEdit(null);
    setIsModalOpen(true);
  };

  // Curating captured messages is a between-chats activity and wants the room a
  // side panel does not have, so the history opens as a full page of its own.
  const openHistory = () => {
    chrome.tabs.create({ url: chrome.runtime.getURL("history.html") });
  };

  // --- Keyboard Navigation Handler ---
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (filteredTemplates.length === 0) return;

    // Arrowing across rows keeps the chosen language; a row that lacks it is
    // read through effectiveChatLang. Arrowing sideways onto a language the
    // row does not have is refused, so the choice never lands on a blank.
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        selectRow(Math.min(activeIndex + 1, filteredTemplates.length - 1));
        break;
      case "ArrowUp":
        e.preventDefault();
        selectRow(Math.max(activeIndex - 1, 0));
        break;
      case "ArrowRight":
        e.preventDefault();
        if (activeTemplate && hasChatLang(activeTemplate, "EN")) {
          setSelectedLang("EN");
        }
        break;
      case "ArrowLeft":
        e.preventDefault();
        if (activeTemplate && hasChatLang(activeTemplate, "SE")) {
          setSelectedLang("SE");
        }
        break;
      case "Enter": {
        e.preventDefault();
        if (activeTemplate && hasChatLang(activeTemplate, activeLang)) {
          handleUseTemplate(
            activeLang === "SE" ? activeTemplate.contentSE : activeTemplate.contentEN
          );
        }
        break;
      }
    }
  };

  return (
    <div className="section-container chat-module-container chat-templates-module">
      <div className="section-header" style={{ marginBottom: "10px" }}>
        <span className="section-title">Chat Templates</span>
        <DynamicButtonRow
          buttons={customButtons}
          formData={formData}
        />
      </div>

      <div className="chat-template-list" ref={listRef}>
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleRowDragEnd}
        >
          <SortableContext
            items={filteredTemplates.map((t) => t.id ?? "")}
            strategy={verticalListSortingStrategy}
          >
            {filteredTemplates.map((t, index) => {
              const isOwner = t.ownerId === userId;
              const isSelected = index === activeIndex;
              const hasSE = hasChatLang(t, "SE");
              const hasEN = hasChatLang(t, "EN");

              return (
                <SortableChatRow
                  key={t.id}
                  id={t.id ?? ""}
                  index={index}
                  isSelected={isSelected}
                  dragDisabled={dragDisabled}
                  onSelect={() => selectRow(index)}
                >
                  {/* Swedish Button */}
                  {hasSE ? (
                    <button
                      className={`chat-template-button ${
                        isSelected && activeLang === "SE" ? "highlighted-btn" : ""
                      }`}
                      onClick={() => {
                        selectRow(index);
                        setSelectedLang("SE");
                        handleUseTemplate(t.contentSE);
                      }}
                      title={t.contentSE}
                    >
                      <FlagSE /> <MarqueeText text={chatTemplateLabel(t, "SE")} />
                    </button>
                  ) : (
                    <MissingLangButton lang="SE" canEdit={isOwner} />
                  )}

                  {/* English Button */}
                  {hasEN ? (
                    <button
                      className={`chat-template-button ${
                        isSelected && activeLang === "EN" ? "highlighted-btn" : ""
                      }`}
                      onClick={() => {
                        selectRow(index);
                        setSelectedLang("EN");
                        handleUseTemplate(t.contentEN);
                      }}
                      title={t.contentEN}
                    >
                      <FlagGB /> <MarqueeText text={chatTemplateLabel(t, "EN")} />
                    </button>
                  ) : (
                    <MissingLangButton lang="EN" canEdit={isOwner} />
                  )}

                  {/* Edit Icon */}
                  {isOwner && (
                    <button
                      className="row-edit-button"
                      onClick={(e) => handleEditClick(e, t)}
                      title="Edit Template"
                    >
                      <PencilIcon />
                    </button>
                  )}
                </SortableChatRow>
              );
            })}
          </SortableContext>
        </DndContext>
        {filteredTemplates.length === 0 && (
          <div className="no-templates-message">No templates found.</div>
        )}
      </div>

      <div className="template-controls" style={{ marginTop: "10px" }}>
        <div className="searchable-select">
          <input
            type="text"
            placeholder="Search templates..."
            value={searchText}
            onChange={(e) => handleSearchChange(e.target.value)}
            onKeyDown={handleKeyDown}
            className="input"
          />
        </div>
        <button
          className={`button-svg ${clickMode === "insert" ? "active" : ""}`}
          title={
            clickMode === "insert"
              ? "Click mode: Insert into chat window (click to switch to copy)"
              : "Click mode: Copy to clipboard (click to switch to insert)"
          }
          onClick={toggleClickMode}
        >
          {clickMode === "insert" ? <SendIcon /> : <CopyIcon />}
        </button>
        <button
          className={`button-svg ${autocompleteEnabled ? "active" : ""}`}
          title={
            autocompleteEnabled
              ? "Autocomplete på (klicka för att stänga av)"
              : "Autocomplete av (klicka för att slå på)"
          }
          onClick={toggleAutocomplete}
        >
          <span style={{ fontSize: "20px", lineHeight: 1 }}>&#x2726;</span>
        </button>
        {canOpenHistory() && (
          <button
            className="button-svg"
            title="Chat history (opens in a new tab)"
            onClick={openHistory}
          >
            <span style={{ fontSize: "20px", lineHeight: 1 }}>&#x21BA;</span>
          </button>
        )}
        <button
          className="button-svg"
          title="Add New Chat Template"
          onClick={handleAddNew}
        >
          <span
            style={{ fontSize: "24px", fontWeight: "bold", lineHeight: 1 }}
          >
            +
          </span>
        </button>
      </div>

      <ChatTemplateModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        templateToEdit={templateToEdit}
        userId={userId}
      />
    </div>
  );
}

import { useState, useMemo, useRef, useEffect } from "react";
import PencilIcon from "../assets/PencilIcon";
import { DynamicButtonRow } from "./DynamicButtonRow";
import type { ModuleCopyConfig } from "../types";
import { replaceTemplateVariables } from "../utils";
import { TemplateModal } from "./TemplateModal";
import { MarqueeText } from "./MarqueeText";

// --- SVG Flags ---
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

interface TemplatesProps {
  onSelectTemplate: (id: string) => void;
  allTemplates: any[]; 
  userId: string;
  customButtons: ModuleCopyConfig;
  data: any;
  templateOptions: any[]; 
}

export function Templates({
  onSelectTemplate, 
  allTemplates,
  userId,
  customButtons,
  data,
}: TemplatesProps) {
  const [searchText, setSearchText] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [selectedLang, setSelectedLang] = useState<"SE" | "EN">("SE");
  
  // Modal State
  const [isModalOpen, setModalOpen] = useState(false);
  const [templateToEdit, setTemplateToEdit] = useState<any | null>(null);

  const listRef = useRef<HTMLDivElement>(null);

  // --- Filter Logic ---
  const filteredTemplates = useMemo(() => {
    if (!searchText) return allTemplates;
    const lower = searchText.toLowerCase();
    return allTemplates.filter((t) => {
      const labelSE = t.labelSE || t.label || "";
      const labelEN = t.labelEN || "";
      return labelSE.toLowerCase().includes(lower) || labelEN.toLowerCase().includes(lower);
    });
  }, [allTemplates, searchText]);

  // --- Reset Highlight on Search ---
  useEffect(() => {
    setHighlightedIndex(0);
    setSelectedLang("SE");
  }, [searchText]);

  // --- Auto-scroll to Highlighted Item ---
  useEffect(() => {
    if (listRef.current && listRef.current.children[highlightedIndex]) {
      const activeElement = listRef.current.children[highlightedIndex] as HTMLElement;
      activeElement.scrollIntoView({ block: 'nearest' });
    }
  }, [highlightedIndex]);

  // --- Copy Logic ---
  const handleCopy = (template: any, lang: "SE" | "EN") => {
    let contentToProcess = "";
    
    if (lang === "SE") {
      // Prioritize explicit SE content, fall back to legacy 'content'
      contentToProcess = template.contentSE || template.content || "";
    } else {
      contentToProcess = template.contentEN || "";
    }

    if (contentToProcess) {
      const finalContent = replaceTemplateVariables(contentToProcess, data);
      navigator.clipboard.writeText(finalContent);
      
      // FIXED: Only trigger parent selection if picking Swedish (Primary).
      if (lang === "SE" && onSelectTemplate) {
        onSelectTemplate(template.id);
      }
      
      setSearchText(""); 
    } else {
      console.warn("No content found for language:", lang);
    }
  };

  const handleEdit = () => {
    setTemplateToEdit(null);
    setModalOpen(true);
  };
  
  const handleEditSpecific = (e: React.MouseEvent, t: any) => {
      e.stopPropagation();
      setTemplateToEdit(t);
      setModalOpen(true);
  };

  // --- Keyboard Navigation ---
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (filteredTemplates.length === 0) return;

    const currentTemplate = filteredTemplates[highlightedIndex];
    const hasEN = currentTemplate ? !!(currentTemplate.labelEN || currentTemplate.contentEN) : false;

    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        setHighlightedIndex((prev) => 
          prev < filteredTemplates.length - 1 ? prev + 1 : prev
        );
        setSelectedLang("SE"); 
        break;
      case "ArrowUp":
        e.preventDefault();
        setHighlightedIndex((prev) => (prev > 0 ? prev - 1 : 0));
        setSelectedLang("SE");
        break;
      case "ArrowRight":
        if (hasEN) {
            e.preventDefault();
            setSelectedLang("EN");
        }
        break;
      case "ArrowLeft":
        e.preventDefault();
        setSelectedLang("SE");
        break;
      case "Enter":
        e.preventDefault();
        if (currentTemplate) {
          handleCopy(currentTemplate, selectedLang);
        }
        break;
    }
  };

  return (
    <>
      <div className="section-container chat-module-container"> 
        <div className="section-header" style={{ marginBottom: "10px" }}>
          <span className="section-title">Templates</span>
          <div className="buttons-wrapper">
            <DynamicButtonRow buttons={customButtons} formData={data} />
          </div>
        </div>

        <div className="chat-template-list" ref={listRef}>
          {filteredTemplates.map((t, index) => {
            const isHighlighted = index === highlightedIndex;
            const labelSE = t.labelSE || t.label || "Untitled";
            const hasEN = !!(t.labelEN || t.contentEN);
            const isOwner = t.ownerId === userId;
            
            return (
              <div key={t.id} className="chat-template-row">
                {/* Swedish Button */}
                <button
                  className={`chat-template-button ${
                    isHighlighted && selectedLang === "SE" ? "highlighted-btn" : ""
                  }`}
                  onClick={() => {
                    setHighlightedIndex(index);
                    setSelectedLang("SE");
                    handleCopy(t, "SE");
                  }}
                  title="Copy Swedish"
                >
                  <FlagSE /> 
                  <MarqueeText text={labelSE} />
                </button>

                {/* English Button */}
                {hasEN && (
                  <button
                    className={`chat-template-button ${
                      isHighlighted && selectedLang === "EN" ? "highlighted-btn" : ""
                    }`}
                    onClick={() => {
                      setHighlightedIndex(index);
                      setSelectedLang("EN");
                      handleCopy(t, "EN");
                    }}
                    title="Copy English"
                  >
                    <FlagGB /> 
                    <MarqueeText text={t.labelEN} />
                  </button>
                )}

                {/* Edit Icon */}
                {isOwner && (
                  <button
                    className="row-edit-button"
                    onClick={(e) => handleEditSpecific(e, t)}
                    title="Edit Template"
                  >
                    <PencilIcon />
                  </button>
                )}
              </div>
            );
          })}
          {filteredTemplates.length === 0 && (
            <div className="no-templates-message">No templates found.</div>
          )}
        </div>

        <div className="template-controls" style={{ marginTop: "10px" }}>
          <div className="searchable-select">
            <input
              type="text"
              placeholder="Search templates..."
              className="input"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              onKeyDown={handleKeyDown}
            />
          </div>

          <button
            className="button-svg"
            title="Create New Template"
            onClick={handleEdit}
          >
            <span style={{ fontSize: "24px", fontWeight: "bold", lineHeight: 1 }}>+</span>
          </button>
        </div>
      </div>

      <TemplateModal
        isOpen={isModalOpen}
        onClose={() => setModalOpen(false)}
        templateToEdit={templateToEdit}
        userId={userId}
      />
    </>
  );
}
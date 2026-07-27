import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import type { ChatTemplateData } from "../types";
import {
  addDocument,
  updateDocument,
  deleteDocument
} from "../services/firestoreService"; // Using your service
import { parseTriggers } from "../utils/triggerParse";
import { upsertTemplateInMirror } from "../sync/autocompleteBridge";

/**
 * The trigger fields as one line of text for the input. The declared type says
 * string[], but the value comes back from Firestore, where an older or
 * hand-edited doc can carry anything - and a `.join` on a non-array would take
 * the whole modal down on open.
 */
const joinTriggers = (list: unknown): string =>
  Array.isArray(list) ? list.join(", ") : "";

interface ChatTemplateModalProps {
  isOpen: boolean;
  onClose: () => void;
  templateToEdit: ChatTemplateData | null;
  userId: string;
}

export function ChatTemplateModal({
  isOpen,
  onClose,
  templateToEdit,
  userId,
}: ChatTemplateModalProps) {
  const [formData, setFormData] = useState<ChatTemplateData>({
    labelSE: "",
    contentSE: "",
    labelEN: "",
    contentEN: "",
    visibility: "private",
    ownerId: userId,
    completeWhole: false,
    triggersSE: [],
    triggersEN: [],
  });

  // The two trigger fields stay raw text while the modal is open, so typing a
  // comma does not reshape the list under the caret. They are parsed into the
  // stored arrays once, on save.
  const [triggersSEText, setTriggersSEText] = useState("");
  const [triggersENText, setTriggersENText] = useState("");

  useEffect(() => {
    if (templateToEdit) {
      setFormData({
        ...templateToEdit,
        // Templates saved before the autocomplete metadata existed lack these
        // fields, and a controlled input must never be handed undefined.
        completeWhole: templateToEdit.completeWhole ?? false,
        triggersSE: templateToEdit.triggersSE ?? [],
        triggersEN: templateToEdit.triggersEN ?? [],
      });
      setTriggersSEText(joinTriggers(templateToEdit.triggersSE));
      setTriggersENText(joinTriggers(templateToEdit.triggersEN));
    } else {
      setFormData({
        labelSE: "",
        contentSE: "",
        labelEN: "",
        contentEN: "",
        visibility: "private",
        ownerId: userId,
        completeWhole: false,
        triggersSE: [],
        triggersEN: [],
      });
      setTriggersSEText("");
      setTriggersENText("");
    }
  }, [templateToEdit, userId, isOpen]);

  const handleChange = (field: keyof ChatTemplateData, value: string) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  const handleSave = async () => {
    if (!formData.labelSE || !formData.contentSE) {
      alert("Swedish label and content are required.");
      return;
    }

    // The trigger fields are free text until this point: they are cleaned once,
    // on the way to the doc, so every reader downstream - mirror, matcher, this
    // modal reopened - gets a list that is already normalized.
    const payload: ChatTemplateData = {
      ...formData,
      triggersSE: parseTriggers(triggersSEText),
      triggersEN: parseTriggers(triggersENText),
    };

    try {
      let id: string;
      if (templateToEdit && templateToEdit.id) {
        await updateDocument("chatTemplates", templateToEdit.id, payload);
        id = templateToEdit.id;
      } else {
        id = await addDocument("chatTemplates", {
          ...payload,
          createdAt: new Date().toISOString(),
        });
      }

      // The panel mirrors the whole corpus whenever Firestore pushes a change,
      // but this modal is also opened from surfaces the panel is not behind -
      // and the autocomplete should know the template the moment it is saved.
      // Kept outside the failure path on purpose, rather than trusted to stay
      // there: the helper swallows its own failures by contract today, and the
      // day it stops doing so is not the day a landed Firestore save should
      // start telling the agent it did not save.
      await upsertTemplateInMirror({ ...payload, id }).catch(() => {});

      onClose();
    } catch (error) {
      console.error("Error saving template:", error);
      alert("Failed to save template.");
    }
  };

  const handleDelete = async () => {
    if (templateToEdit?.id && window.confirm("Delete this template?")) {
        await deleteDocument("chatTemplates", templateToEdit.id);
        onClose();
    }
  }

  if (!isOpen) return null;

  const isOwner = templateToEdit ? templateToEdit.ownerId === userId : true;

  return createPortal(
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{maxWidth: '500px'}}>
        {/*
          Read off the id rather than off the prefill: the history page opens
          this modal with a template that has no id yet - a mined line, filled
          in - and that is a new template being written, not an existing one
          being edited. `handleSave` splits on the same id.
        */}
        <h2>{templateToEdit?.id ? "Edit Chat Template" : "New Chat Template"}</h2>

        <div className="modal-form" style={{ gap: '15px' }}>
          
          <div style={{display:'flex', justifyContent:'flex-end'}}>
             <select 
                value={formData.visibility}
                onChange={(e) => handleChange("visibility", e.target.value as "public"|"private")}
                disabled={!isOwner}
             >
                 <option value="private">Private</option>
                 <option value="public">Public</option>
             </select>
          </div>

          <div style={{border:'1px solid var(--color-border)', padding:'10px', borderRadius:'var(--border-radius)', backgroundColor: 'var(--color-containerbg2)'}}>
             <h4 style={{marginTop:0, marginBottom:'10px', color: 'var(--color-primary)'}}>🇸🇪 Svenska</h4>
             <input
               type="text"
               placeholder="Label (t.ex. 'Hej')"
               value={formData.labelSE}
               onChange={(e) => handleChange("labelSE", e.target.value)}
               disabled={!isOwner}
               style={{marginBottom: '10px'}}
             />
             <textarea
               placeholder="Content..."
               rows={3}
               value={formData.contentSE}
               onChange={(e) => handleChange("contentSE", e.target.value)}
               disabled={!isOwner}
               style={{fontFamily: 'monospace', marginBottom: '10px'}}
             />
             <input
               type="text"
               placeholder="Triggers, kommaseparerade (t.ex. 'bok, boknr')"
               value={triggersSEText}
               onChange={(e) => setTriggersSEText(e.target.value)}
               disabled={!isOwner}
             />
          </div>

          <div style={{border:'1px solid var(--color-border)', padding:'10px', borderRadius:'var(--border-radius)', backgroundColor: 'var(--color-containerbg2)'}}>
             <h4 style={{marginTop:0, marginBottom:'10px', color: 'var(--color-primary)'}}>🇬🇧 English</h4>
             <input
               type="text"
               placeholder="Label (e.g., 'Hello')"
               value={formData.labelEN}
               onChange={(e) => handleChange("labelEN", e.target.value)}
               disabled={!isOwner}
               style={{marginBottom: '10px'}}
             />
             <textarea
               placeholder="Content..."
               rows={3}
               value={formData.contentEN}
               onChange={(e) => handleChange("contentEN", e.target.value)}
               disabled={!isOwner}
               style={{fontFamily: 'monospace', marginBottom: '10px'}}
             />
             <input
               type="text"
               placeholder="Triggers, comma-separated (e.g., 'book, bookingno')"
               value={triggersENText}
               onChange={(e) => setTriggersENText(e.target.value)}
               disabled={!isOwner}
             />
          </div>

          <label style={{display:'flex', alignItems:'center', gap:'8px', cursor: isOwner ? 'pointer' : 'default'}}>
            <input
              type="checkbox"
              checked={formData.completeWhole ?? false}
              onChange={(e) => setFormData((prev) => ({ ...prev, completeWhole: e.target.checked }))}
              disabled={!isOwner}
              style={{width:'auto', margin:0}}
            />
            Complete whole template on Tab
          </label>
        </div>

        <div className="modal-actions">
          <div className="modal-actions-left">
            {isOwner && <button onClick={handleSave}>Save</button>}
            {isOwner && templateToEdit?.id && <button onClick={handleDelete} className="button-logout">Delete</button>}
          </div>
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>,
    document.body
  );
}
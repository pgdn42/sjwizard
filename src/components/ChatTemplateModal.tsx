import { useState, useEffect, useRef } from "react";
import type { MouseEvent } from "react";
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

/** A form field as trimmed text, whatever an older doc left in it. */
const filled = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

/**
 * Why the form cannot be saved as it stands, or null when it can. A template is
 * one language or both, never neither - and never half of one: a label with no
 * content offers an empty button, and content with no label cannot be found.
 * Triggers are checked apart from that, because a language can be left wholly
 * empty and still carry a trigger, and the matcher only indexes a language's
 * triggers against that language's content - so those codes would be saved and
 * then silently never fire.
 */
function saveProblem(
  form: ChatTemplateData,
  triggersSE: string[],
  triggersEN: string[]
): string | null {
  const se = { label: filled(form.labelSE), content: filled(form.contentSE) };
  const en = { label: filled(form.labelEN), content: filled(form.contentEN) };

  if (triggersSE.length > 0 && !se.content) {
    return "Swedish triggers need Swedish content.";
  }
  if (triggersEN.length > 0 && !en.content) {
    return "English triggers need English content.";
  }
  if (!se.label !== !se.content) {
    return "Fill in both the Swedish label and content, or leave both empty.";
  }
  if (!en.label !== !en.content) {
    return "Fill in both the English label and content, or leave both empty.";
  }
  if (!se.label && !en.label) {
    return "Fill in the label and content for at least one language.";
  }
  return null;
}

/**
 * Everything the agent can change, as one comparable string. Only the fields
 * with an input behind them go in - the id, owner and creation time come along
 * with an edit but are never typed, so they can never make the form dirty.
 */
const fingerprint = (
  form: ChatTemplateData,
  triggersSEText: string,
  triggersENText: string
): string =>
  JSON.stringify([
    form.labelSE,
    form.contentSE,
    form.labelEN,
    form.contentEN,
    form.visibility,
    form.completeWhole ?? false,
    triggersSEText,
    triggersENText,
  ]);

const blankTemplate = (userId: string): ChatTemplateData => ({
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

interface ChatTemplateModalProps {
  isOpen: boolean;
  onClose: () => void;
  templateToEdit: ChatTemplateData | null;
  userId: string;
  /**
   * Called with the doc id once a create or an update has landed in Firestore,
   * just before the modal closes itself. Not called for a failed save, for a
   * delete, or for a close without saving.
   */
  onSaved?: (id: string) => void;
}

export function ChatTemplateModal({
  isOpen,
  onClose,
  templateToEdit,
  userId,
  onSaved,
}: ChatTemplateModalProps) {
  const [formData, setFormData] = useState<ChatTemplateData>(() =>
    blankTemplate(userId)
  );

  // The two trigger fields stay raw text while the modal is open, so typing a
  // comma does not reshape the list under the caret. They are parsed into the
  // stored arrays once, on save.
  const [triggersSEText, setTriggersSEText] = useState("");
  const [triggersENText, setTriggersENText] = useState("");

  // What the form held when it opened, to tell an untouched form - which may
  // close without a word - from one with the agent's typing in it.
  const openedWith = useRef("");

  // A save or delete in flight. The state greys the buttons out; the ref is
  // what actually stops a second click, because two clicks inside one tick
  // both see the state from before either of them set it - and each would
  // otherwise send its own addDocument, which is two templates.
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  // Whether the press that ends in a click on the overlay also started there.
  // Selecting text in a textarea and letting go past the edge of the box fires
  // the click on the overlay - the nearest ancestor of both ends - and that is
  // the agent selecting text, not the agent asking to leave.
  const pressedOnOverlay = useRef(false);

  useEffect(() => {
    const seeded: ChatTemplateData = templateToEdit
      ? {
          ...templateToEdit,
          // Templates saved before the autocomplete metadata existed lack these
          // fields, and a controlled input must never be handed undefined.
          completeWhole: templateToEdit.completeWhole ?? false,
          triggersSE: templateToEdit.triggersSE ?? [],
          triggersEN: templateToEdit.triggersEN ?? [],
        }
      : blankTemplate(userId);
    const seText = templateToEdit ? joinTriggers(templateToEdit.triggersSE) : "";
    const enText = templateToEdit ? joinTriggers(templateToEdit.triggersEN) : "";

    setFormData(seeded);
    setTriggersSEText(seText);
    setTriggersENText(enText);
    openedWith.current = fingerprint(seeded, seText, enText);
    busyRef.current = false;
    setBusy(false);
    pressedOnOverlay.current = false;
  }, [templateToEdit, userId, isOpen]);

  const handleChange = (field: keyof ChatTemplateData, value: string) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  const isDirty = () =>
    fingerprint(formData, triggersSEText, triggersENText) !== openedWith.current;

  // Every way out that is not a save comes through here. A form the agent has
  // typed into is not thrown away on a stray click without asking first.
  const requestClose = () => {
    if (isDirty() && !window.confirm("Discard unsaved changes?")) return;
    onClose();
  };

  const handleOverlayMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    pressedOnOverlay.current = e.target === e.currentTarget;
  };

  const handleOverlayClick = (e: MouseEvent<HTMLDivElement>) => {
    const onBackdrop = e.target === e.currentTarget && pressedOnOverlay.current;
    pressedOnOverlay.current = false;
    if (onBackdrop) requestClose();
  };

  const handleSave = async () => {
    if (busyRef.current) return;

    const triggersSE = parseTriggers(triggersSEText);
    const triggersEN = parseTriggers(triggersENText);
    const problem = saveProblem(formData, triggersSE, triggersEN);
    if (problem) {
      alert(problem);
      return;
    }

    busyRef.current = true;
    setBusy(true);

    // The trigger fields are free text until this point: they are cleaned once,
    // on the way to the doc, so every reader downstream - mirror, matcher, this
    // modal reopened - gets a list that is already normalized.
    const payload: ChatTemplateData = { ...formData, triggersSE, triggersEN };
    // An edit arrives with the doc id on it. The id is where the doc lives, not
    // something the doc says about itself, so it is never written as a field.
    delete payload.id;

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

      // The save has landed by now, so a caller's hook failing must not reach
      // the catch below: "Failed to save" over a doc that exists invites the
      // agent to save it a second time.
      try {
        onSaved?.(id);
      } catch (error) {
        console.error("onSaved failed after a landed save:", error);
      }
      onClose();
    } catch (error) {
      console.error("Error saving template:", error);
      alert("Failed to save template.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (busyRef.current) return;
    if (templateToEdit?.id && window.confirm("Delete this template?")) {
        busyRef.current = true;
        setBusy(true);
        try {
          await deleteDocument("chatTemplates", templateToEdit.id);
          onClose();
        } finally {
          busyRef.current = false;
          setBusy(false);
        }
    }
  }

  if (!isOpen) return null;

  const isOwner = templateToEdit ? templateToEdit.ownerId === userId : true;

  return createPortal(
    <div
      className="modal-overlay"
      onMouseDown={handleOverlayMouseDown}
      onClick={handleOverlayClick}
    >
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
            {isOwner && (
              <button onClick={handleSave} disabled={busy}>
                {busy ? "Saving…" : "Save"}
              </button>
            )}
            {isOwner && templateToEdit?.id && <button onClick={handleDelete} disabled={busy} className="button-logout">Delete</button>}
          </div>
          <button onClick={requestClose}>Cancel</button>
        </div>
      </div>
    </div>,
    document.body
  );
}
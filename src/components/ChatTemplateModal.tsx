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
import type { AssistConfig, RephraseRequest, TargetLang } from "../assist/types";
import { AssistError, createSjRagClient } from "../assist/sjRagClient";
import {
  getAssistConfig,
  hasHostPermission,
  requestHostPermission,
  subscribeAssistConfig,
  subscribePermissions,
} from "../sync/assistConfig";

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

// --- the sj-rag helpers ------------------------------------------------------
//
// Polish and Fill send what the agent is writing to the user's own sj-rag, and
// only on a click. They are the one part of this form that waits on the
// network while the agent can keep typing, so every result is checked against
// the form as it stands when the answer lands, not as it stood when the button
// was pressed.

type Lang = "SE" | "EN";
type TextField = "labelSE" | "contentSE" | "labelEN" | "contentEN";

const TARGET: Record<Lang, TargetLang> = { SE: "sv", EN: "en" };
const LANG_NAME: Record<Lang, string> = { SE: "Swedish", EN: "English" };
const otherLang = (lang: Lang): Lang => (lang === "SE" ? "EN" : "SE");

const LABEL_INSTRUCTION = "This is a short button label; keep it to a few words.";
const STALE_TEXT = "Text changed while polishing — try again";

type HelperKind = `polish${Lang}` | `fill${Lang}`;

/** One helper click: what it sends, and where the answers go. */
interface HelperJob {
  kind: HelperKind;
  /**
   * The fields the requests were built from, as they were. The answers only
   * go in while the form still holds exactly these.
   */
  source: Partial<Record<TextField, string>>;
  writes: { field: TextField; request: Omit<RephraseRequest, "signal"> }[];
  /** Set when the writes land in the other language, over what may be there. */
  overwrites?: Lang;
}

/**
 * The alert for a failed helper call, or null when there is nothing to say:
 * an abort is the modal closing, or a sibling request being called off.
 */
function helperErrorText(error: unknown): string | null {
  if (error instanceof AssistError) {
    return error.kind === "aborted" ? null : error.message;
  }
  return "Something went wrong talking to sj-rag.";
}

/**
 * The saved sj-rag config and whether Chrome lets this page reach it. Both can
 * change under an open modal - the Settings tab in another view, a revoke in
 * chrome://extensions - so both are followed rather than read once.
 */
function useAssistAccess() {
  const [config, setConfig] = useState<AssistConfig | null>(null);
  const [permitted, setPermitted] = useState(false);

  useEffect(() => {
    let live = true;
    // A change heard before the first read comes back is newer than that read.
    let heard = false;
    getAssistConfig().then((stored) => {
      if (live && !heard) setConfig(stored);
    });
    const unsubscribe = subscribeAssistConfig((next) => {
      heard = true;
      if (live) setConfig(next);
    });
    return () => {
      live = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!config) {
      setPermitted(false);
      return;
    }
    let live = true;
    // Checks can overlap when permissions change twice in a row; only the
    // latest one may answer.
    let latest = 0;
    const check = () => {
      const mine = ++latest;
      hasHostPermission(config.baseUrl).then((ok) => {
        if (live && mine === latest) setPermitted(ok);
      });
    };
    check();
    const unsubscribe = subscribePermissions(check);
    return () => {
      live = false;
      unsubscribe();
    };
  }, [config]);

  // Chrome only prompts inside the click's own gesture, so the request is the
  // first thing this reaches - no await, no state read that could wait.
  const grant = () => {
    if (!config) return;
    requestHostPermission(config.baseUrl).then((ok) => {
      if (ok) setPermitted(true);
    });
  };

  return { config, permitted, grant };
}

const helperButtonStyle = { padding: "4px 8px", fontSize: "0.85em" };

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
  /**
   * Where a new template goes, resolving to its id. Firestore unless the caller
   * says otherwise: the history page follows wherever the panel keeps things.
   */
  createTemplate?: (template: ChatTemplateData) => Promise<string>;
}

const createInFirestore = (template: ChatTemplateData) =>
  addDocument("chatTemplates", template);

export function ChatTemplateModal({
  isOpen,
  onClose,
  templateToEdit,
  userId,
  onSaved,
  createTemplate = createInFirestore,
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

  const assist = useAssistAccess();

  // The sj-rag helper in flight, if any: which one for the buttons, and its
  // abort for the latch and for closing. As with `busy`, the ref is what stops
  // a second click inside the same tick.
  const [helper, setHelper] = useState<HelperKind | null>(null);
  const helperCall = useRef<AbortController | null>(null);

  // Bumped every time the form is seeded - opened, closed, handed another
  // template. A helper answer that set out under an older generation belongs
  // to a form that no longer exists and is dropped without a word.
  const generation = useRef(0);

  // The form as last rendered, for a helper answer that lands after its
  // click's render is long gone.
  const latestForm = useRef(formData);
  latestForm.current = formData;

  useEffect(() => {
    generation.current += 1;
    helperCall.current?.abort();
    helperCall.current = null;
    setHelper(null);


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

  // The history page closes the modal by unmounting it rather than through
  // isOpen, and a request it started should not outlive it either.
  useEffect(
    () => () => {
      helperCall.current?.abort();
      helperCall.current = null;
    },
    []
  );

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
    // A helper answer landing mid-save would change the form under a doc that
    // has already been sent.
    if (busyRef.current || helperCall.current) return;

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
        id = await createTemplate({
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
    if (busyRef.current || helperCall.current) return;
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

  const runHelper = async (job: HelperJob) => {
    const { config } = assist;
    if (!config || !assist.permitted) return;
    if (busyRef.current || helperCall.current) return;

    const call = new AbortController();
    helperCall.current = call;
    const startedIn = generation.current;
    setHelper(job.kind);

    // Every request goes out first and nothing is written until all of them
    // are back: a Fill that got its content but not its label would leave the
    // other language half one thing and half another.
    let texts: string[];
    try {
      const client = createSjRagClient(config);
      texts = await Promise.all(
        job.writes.map(({ request }) =>
          client.rephrase({ ...request, signal: call.signal }).then((r) => r.text)
        )
      );
    } catch (error) {
      // One failure sinks the lot, so the sibling still out is called off.
      call.abort();
      const text = helperErrorText(error);
      if (text && generation.current === startedIn) alert(text);
      return;
    } finally {
      // A reseed has already cleared the latch; a stale call must not clear a
      // newer one's.
      if (helperCall.current === call) {
        helperCall.current = null;
        setHelper(null);
      }
    }

    if (generation.current !== startedIn) return;

    const now = latestForm.current;
    const changed = (Object.keys(job.source) as TextField[]).some(
      (field) => now[field] !== job.source[field]
    );
    if (changed) {
      alert(STALE_TEXT);
      return;
    }
    if (texts.some((text) => !text.trim())) {
      alert("sj-rag sent back an empty text.");
      return;
    }

    // Checked against the form as it is now, not as it was at the click: the
    // agent may have typed into the target side while the answer was on its
    // way.
    if (job.overwrites) {
      const parts = job.writes
        .filter(({ field }) => filled(now[field]))
        .map(({ field }) => (field.startsWith("label") ? "label" : "content"));
      if (
        parts.length > 0 &&
        !window.confirm(
          `Replace the ${LANG_NAME[job.overwrites]} ${parts.join(" and ")}?`
        )
      ) {
        return;
      }
    }

    const updates: Partial<Record<TextField, string>> = {};
    job.writes.forEach(({ field }, i) => {
      updates[field] = texts[i];
    });
    setFormData((prev) => ({ ...prev, ...updates }));
  };

  const handlePolish = (lang: Lang) => {
    const field: TextField = `content${lang}`;
    const text = formData[field];
    void runHelper({
      kind: `polish${lang}`,
      source: { [field]: text },
      writes: [{ field, request: { text, target: TARGET[lang], style: "polish" } }],
    });
  };

  const handleFill = (to: Lang) => {
    const from = otherLang(to);
    const label = formData[`label${from}`];
    const content = formData[`content${from}`];
    const target = TARGET[to];

    const writes: HelperJob["writes"] = [
      { field: `content${to}`, request: { text: content, target, style: "polish" } },
    ];
    // A label is only sent when there is one: an empty request would be a
    // 400, and an empty label on the source side says nothing to translate.
    if (filled(label)) {
      writes.push({
        field: `label${to}`,
        request: { text: label, target, style: "polish", instruction: LABEL_INSTRUCTION },
      });
    }

    void runHelper({
      kind: `fill${to}`,
      source: { [`label${from}`]: label, [`content${from}`]: content },
      writes,
      overwrites: to,
    });
  };

  if (!isOpen) return null;

  const isOwner = templateToEdit ? templateToEdit.ownerId === userId : true;

  // The helpers write into the fields, so they are only offered where the
  // fields can be written: to the owner, with a server set up.
  const helpersShown = isOwner && assist.config !== null;
  const helperLocked = busy || helper !== null;

  const helperRow = (lang: Lang) => {
    if (!helpersShown || !assist.permitted) return null;
    const from = otherLang(lang);
    return (
      <div style={{display:'flex', justifyContent:'flex-end', gap:'6px', marginBottom:'10px'}}>
        <button
          type="button"
          style={helperButtonStyle}
          title={`Polish the ${LANG_NAME[lang]} content with sj-rag`}
          disabled={helperLocked || !filled(formData[`content${lang}`])}
          onClick={() => handlePolish(lang)}
        >
          {helper === `polish${lang}` ? "Polishing…" : "✨ Polish"}
        </button>
        <button
          type="button"
          style={helperButtonStyle}
          title={`Write the ${LANG_NAME[lang]} side from the ${LANG_NAME[from]} one with sj-rag`}
          disabled={helperLocked || !filled(formData[`content${from}`])}
          onClick={() => handleFill(lang)}
        >
          {helper === `fill${lang}` ? "Filling…" : `Fill ${lang} from ${from}`}
        </button>
      </div>
    );
  };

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

          {helpersShown && !assist.permitted && (
            <div style={{display:'flex', alignItems:'center', justifyContent:'space-between', gap:'8px'}}>
              <span style={{fontSize:'0.85em'}}>Polish and Fill need Chrome access to sj-rag.</span>
              <button type="button" style={helperButtonStyle} onClick={assist.grant}>
                Grant access
              </button>
            </div>
          )}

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
             {helperRow("SE")}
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
             {helperRow("EN")}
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
              <button onClick={handleSave} disabled={helperLocked}>
                {busy ? "Saving…" : "Save"}
              </button>
            )}
            {isOwner && templateToEdit?.id && <button onClick={handleDelete} disabled={helperLocked} className="button-logout">Delete</button>}
          </div>
          <button onClick={requestClose}>Cancel</button>
        </div>
      </div>
    </div>,
    document.body
  );
}
// The Assist tab: polish, shorten, soften or translate a reply before it goes
// to the customer.
//
// The text box is the only thing sent - typed, grabbed from the CXone draft,
// or handed over from a RAG answer - never the captured chat. The target
// language follows that text, not the chat's queue, until the agent flips the
// switch. The result reaches CXone only through a click: Insert at the caret,
// or Replace, which the store offers only for a result made from exactly the
// draft that was grabbed.
import { useState } from "react";
import type {
  AssistStore,
  AssistStoreState,
  RephraseStyle,
  TargetLang,
} from "../assist/types";

interface AssistTabProps {
  store: AssistStore;
  state: AssistStoreState;
}

/** Why a composer read or replace failed, in words the agent can act on. */
function composerFailureText(reason: string): string {
  switch (reason) {
    case "changed":
      return "The draft changed after you grabbed it. Grab it again or use Insert.";
    case "other-conversation":
      return "That draft belongs to another conversation.";
    case "ambiguous":
    case "no-composer":
      return "Couldn't find the chat box. Click into it and try again.";
    case "write-failed":
      return "The chat box didn't accept the text. Use Copy.";
    case "no-tab":
      return "No CXone tab is open.";
    case "no-response":
      return "CXone didn't answer. Reload its tab and try again.";
    case "not-eligible":
      return "Grab the draft again to replace it.";
    default:
      return "Something went wrong talking to CXone.";
  }
}

/** The reason a rejected grab carries (the bridge's ComposerError), if any. */
function reasonOf(error: unknown): string {
  const reason = (error as { reason?: unknown } | null)?.reason;
  return typeof reason === "string" ? reason : "";
}

const CHIPS: { style: RephraseStyle; label: string }[] = [
  { style: "shorter", label: "Shorter" },
  { style: "friendlier", label: "Friendlier" },
  { style: "formal", label: "More formal" },
];

const TARGETS: { target: TargetLang; label: string }[] = [
  { target: "sv", label: "SE" },
  { target: "en", label: "EN" },
];

const ORIGIN_TEXT = {
  typed: null,
  grabbed: "From the chat box",
  rag: "From a RAG answer",
} as const;

type Notice = { kind: "ok" | "error"; text: string } | null;

export function AssistTab({ store, state }: AssistTabProps) {
  const assist = state.assist;
  const [notice, setNotice] = useState<Notice>(null);
  const [grabbing, setGrabbing] = useState(false);

  const running = assist.status === "running";
  const hasInput = assist.input.trim().length > 0;
  const canReplace = store.canReplace();

  const grab = async () => {
    setNotice(null);
    setGrabbing(true);
    try {
      await store.grab();
    } catch (error) {
      setNotice({ kind: "error", text: composerFailureText(reasonOf(error)) });
    } finally {
      setGrabbing(false);
    }
  };

  const run = (style: RephraseStyle) => {
    setNotice(null);
    store.run(style);
  };

  const retry = () => {
    setNotice(null);
    store.retry();
  };

  const copy = async () => {
    const ok = await store.copyResult();
    setNotice(ok ? { kind: "ok", text: "Copied" } : { kind: "error", text: "Couldn't copy." });
  };

  const insert = async () => {
    const ok = await store.insertResult();
    setNotice(
      ok
        ? { kind: "ok", text: "Inserted" }
        : { kind: "error", text: "Couldn't insert. Click into the chat box and try again, or use Copy." }
    );
  };

  const replace = async () => {
    const response = await store.replaceDraft();
    setNotice(
      response.success
        ? { kind: "ok", text: "Replaced the draft" }
        : { kind: "error", text: composerFailureText(response.reason) }
    );
  };

  const clear = () => {
    setNotice(null);
    store.clearAssist();
  };

  const originText = ORIGIN_TEXT[assist.inputOrigin];

  return (
    <div className="assistant-assist">
      <div className="assistant-toolbar">
        <button onClick={grab} disabled={grabbing}>
          Grab draft
        </button>
        <div
          className={`assistant-target ${assist.targetPinned ? "pinned" : ""}`}
          role="group"
          aria-label="Target language"
          title={
            assist.targetPinned
              ? "Pinned. Grabbing or handing over new text lets it follow the text again."
              : "Follows the language of the text. Click to pin."
          }
        >
          {TARGETS.map(({ target, label }) => (
            <button
              key={target}
              className={assist.target === target ? "active" : ""}
              aria-pressed={assist.target === target}
              onClick={() => store.setTarget(target)}
            >
              {label}
            </button>
          ))}
          {assist.targetPinned && <span className="assistant-pin-label">pinned</span>}
        </div>
        {(hasInput || assist.result) && (
          <button className="assistant-link-button" onClick={clear}>
            Clear
          </button>
        )}
      </div>

      <textarea
        className="assistant-input"
        rows={5}
        placeholder="Type a reply, grab the draft from the chat box, or hand over a RAG answer…"
        aria-label="Text to rephrase"
        value={assist.input}
        onChange={(e) => store.setInput(e.target.value)}
      />
      {originText && hasInput && <div className="assistant-muted">{originText}</div>}

      <input
        type="text"
        className="assistant-instruction"
        placeholder="Optional instruction, e.g. mention the refund form"
        aria-label="Instruction"
        value={assist.instruction}
        onChange={(e) => store.setInstruction(e.target.value)}
      />

      <div className="assistant-actions">
        <button className="assistant-primary" onClick={() => run("polish")} disabled={!hasInput || running}>
          ✨ Polish
        </button>
        {CHIPS.map(({ style, label }) => (
          <button
            key={style}
            className="assistant-chip"
            onClick={() => run(style)}
            disabled={!hasInput || running}
          >
            {label}
          </button>
        ))}
      </div>

      {running && (
        <div className="assistant-progress">
          <span className="assistant-spinner" aria-hidden="true" />
          <span className="assistant-progress-text">Working…</span>
        </div>
      )}

      {assist.status === "error" && assist.error && (
        <div className="assistant-error" role="alert">
          <span>{assist.error.message}</span>
          <button className="assistant-link-button" onClick={retry}>
            Try again
          </button>
        </div>
      )}

      {assist.result && (
        <div className="assistant-result">
          <div className="assistant-result-text">{assist.result.text}</div>
          <div className="assistant-actions">
            <button onClick={copy}>Copy</button>
            <button onClick={insert}>Insert at cursor</button>
            <button
              onClick={replace}
              disabled={!canReplace}
              title={
                canReplace
                  ? "Replace the draft in the chat box with this"
                  : "Only for a result made from the grabbed draft, unchanged since"
              }
            >
              Replace draft
            </button>
            <button onClick={retry} disabled={running}>
              Try again
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div
          className={notice.kind === "error" ? "assistant-error" : "assistant-muted"}
          role={notice.kind === "error" ? "alert" : undefined}
        >
          {notice.text}
        </div>
      )}
    </div>
  );
}

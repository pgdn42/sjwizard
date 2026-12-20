// The RAG tab: questions to sj-rag as threads, the way sj-rag's own chat page
// shows them. A new question starts a new thread; "Följ upp" continues one.
//
// What an answer offers is deliberately narrow. Copy and → Assist take the
// answer body only - the sources block and the internal routine line are for
// the agent to read, never to paste to a customer - and with no body (a server
// that predates it) neither is offered. Nothing here writes into CXone.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import type { AssistStore, AssistStoreState, RagSource, Thread, Turn } from "../assist/types";
import { SafeMarkdown } from "../assist/SafeMarkdown";

interface RagTabProps {
  store: AssistStore;
  state: AssistStoreState;
}

/** Only an http(s) address becomes a link; anything else is shown as text. */
function isWebUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/** Enter sends; Shift+Enter is a new line. */
function submitOnEnter(send: () => void) {
  return (e: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };
}

function Sources({ sources }: { sources: RagSource[] }) {
  if (sources.length === 0) return null;
  return (
    <ul className="assistant-sources">
      {sources.map((source, index) => {
        const label = source.section ? `${source.title} – ${source.section}` : source.title;
        return (
          <li key={index} className={source.internal ? "assistant-source-internal" : undefined}>
            {isWebUrl(source.url) ? (
              <a href={source.url} target="_blank" rel="noopener noreferrer" title={source.url}>
                {label || source.url}
              </a>
            ) : (
              <span>{label || source.url}</span>
            )}
            {source.internal && (
              <span
                className="assistant-internal-badge"
                title="Staff-only KB: fine to read, not to send to a customer"
              >
                Intern
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

interface TurnViewProps {
  turn: Turn;
  store: AssistStore;
}

function TurnView({ turn, store }: TurnViewProps) {
  const [copyNote, setCopyNote] = useState<string | null>(null);
  const result = turn.result;
  // A server from before answerBody sends none; then nothing is copyable.
  const body = typeof result?.answerBody === "string" && result.answerBody.trim() ? result.answerBody : null;

  const copy = async () => {
    if (!body) return;
    try {
      await navigator.clipboard.writeText(body);
      setCopyNote("Copied");
    } catch {
      setCopyNote("Couldn't copy");
    }
  };

  return (
    <div className="assistant-turn" data-turn-id={turn.id}>
      <div className="assistant-question">{turn.question}</div>

      {turn.status === "pending" && (
        <div className="assistant-progress">
          <span className="assistant-spinner" aria-hidden="true" />
          <span className="assistant-progress-text">{turn.progress || "Söker…"}</span>
          <button className="assistant-link-button" onClick={() => store.stop(turn.id)}>
            Stop
          </button>
        </div>
      )}

      {turn.status === "stopped" && <div className="assistant-muted">Stoppad.</div>}

      {turn.status === "error" && (
        <div className="assistant-error" role="alert">
          {turn.error?.message || "Something went wrong."}
        </div>
      )}

      {turn.status === "done" && result && (
        <>
          {body ? (
            <SafeMarkdown text={body} className="assistant-answer" />
          ) : (
            <>
              <SafeMarkdown text={result.answer} className="assistant-answer" />
              <div className="assistant-muted">
                This answer came without a copy-safe body. Restart sj-rag to get Copy back.
              </div>
            </>
          )}

          {result.internalNote && (
            <div className="assistant-internal-note">
              <span className="assistant-internal-label">Intern rutin</span>
              <span>{result.internalNote}</span>
            </div>
          )}

          <Sources sources={result.sources ?? []} />

          <div className="assistant-actions">
            {body && (
              <>
                <button onClick={copy}>Copy</button>
                <button onClick={() => store.handoff(turn.id)} title="Polish or translate it in the Assist tab">
                  → Assist
                </button>
              </>
            )}
            {/* The pair wraps as one when the module is narrow. */}
            <span className="assistant-rating">
              <button
                className={`assistant-rate ${turn.rating === 1 ? "active" : ""}`}
                aria-pressed={turn.rating === 1}
                aria-label="Good answer"
                title="Good answer"
                onClick={() => store.rate(turn.id, 1)}
              >
                👍
              </button>
              <button
                className={`assistant-rate ${turn.rating === -1 ? "active" : ""}`}
                aria-pressed={turn.rating === -1}
                aria-label="Bad answer"
                title="Bad answer"
                onClick={() => store.rate(turn.id, -1)}
              >
                👎
              </button>
            </span>
            {copyNote && <span className="assistant-muted">{copyNote}</span>}
          </div>
        </>
      )}
    </div>
  );
}

function ThreadCard({ thread, store }: { thread: Thread; store: AssistStore }) {
  const [followUp, setFollowUp] = useState("");
  const pending = thread.turns.some((t) => t.status === "pending");

  const send = () => {
    if (pending || !followUp.trim()) return;
    store.followUp(thread.id, followUp);
    setFollowUp("");
  };

  return (
    <div className="assistant-thread">
      {thread.turns.map((turn) => (
        <TurnView key={turn.id} turn={turn} store={store} />
      ))}
      <div className="assistant-input-row">
        <input
          type="text"
          className="assistant-follow-up"
          placeholder="Följ upp…"
          aria-label="Följ upp"
          value={followUp}
          onChange={(e) => setFollowUp(e.target.value)}
          onKeyDown={submitOnEnter(send)}
        />
        <button onClick={send} disabled={pending || !followUp.trim()}>
          Följ upp
        </button>
      </div>
    </div>
  );
}

/** The turn asked last; on a tie the later one in thread order. */
function newestTurnId(threads: Thread[]): string | null {
  let newest: Turn | null = null;
  for (const thread of threads) {
    for (const turn of thread.turns) {
      if (!newest || turn.askedAt >= newest.askedAt) newest = turn;
    }
  }
  return newest?.id ?? null;
}

/**
 * Scrolls `list` the least distance that shows `el`, like scrollIntoView's
 * "nearest" but without touching any ancestor. A turn taller than the list is
 * shown from its top, where the question is.
 */
function revealInList(list: HTMLElement, el: HTMLElement) {
  const rect = el.getBoundingClientRect();
  const top = rect.top - list.getBoundingClientRect().top + list.scrollTop;
  const bottom = top + rect.height;
  const view = list.clientHeight;
  if (top < list.scrollTop || bottom - top > view) list.scrollTop = top;
  else if (bottom > list.scrollTop + view) list.scrollTop = bottom - view;
}

export function RagTab({ store, state }: RagTabProps) {
  const [question, setQuestion] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);
  const { threads } = state;

  // Scrolled to the newest turn when one is added - not when an answer lands
  // in an older thread, which would yank the list away from what is being read.
  // Keyed on the newest turn's id, not on a count: the store's budget can evict
  // an old thread in the same update that adds a turn, so the count stays put.
  // Only the list ever scrolls, never scrollIntoView: that also scrolls every
  // ancestor, and the saved threads arrive after mount (the store hydrates on
  // first subscribe), so it would pull the side panel to this module unasked.
  const newestId = newestTurnId(threads);
  const lastNewest = useRef(newestId);
  useEffect(() => {
    const list = listRef.current;
    if (list && newestId && newestId !== lastNewest.current) {
      const turns = list.querySelectorAll<HTMLElement>("[data-turn-id]");
      const el = Array.from(turns).find((t) => t.dataset.turnId === newestId);
      // From an empty list (hydration, or the first question after Clear) the
      // list opens at its end, the same as a fresh mount.
      if (lastNewest.current === null || !el) list.scrollTop = list.scrollHeight;
      else revealInList(list, el);
    }
    lastNewest.current = newestId;
  }, [newestId]);

  // The module remounts on every collapse and fullscreen, so each mount opens
  // on the newest thread.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, []);

  const ask = () => {
    if (!question.trim()) return;
    store.ask(question);
    setQuestion("");
  };

  const clear = () => {
    if (window.confirm("Clear every RAG thread? This can't be undone.")) store.clearThreads();
  };

  return (
    <div className="assistant-rag">
      <div className="assistant-threads" ref={listRef}>
        {threads.length === 0 && (
          <div className="assistant-muted">Ask about SJ policy or products. Answers are in Swedish.</div>
        )}
        {threads.map((thread) => (
          <ThreadCard key={thread.id} thread={thread} store={store} />
        ))}
      </div>

      <div className="assistant-input-row assistant-new-question">
        <textarea
          rows={2}
          placeholder="Ny fråga…"
          aria-label="Ny fråga"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={submitOnEnter(ask)}
        />
        <div className="assistant-stack">
          <button className="assistant-primary" onClick={ask} disabled={!question.trim()}>
            Fråga
          </button>
          {threads.length > 0 && (
            <button className="assistant-link-button" onClick={clear}>
              Clear
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

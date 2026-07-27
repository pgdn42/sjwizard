// One conversation, read the way it was held: the customer down the left, our
// side down the right, oldest at the top.
//
// The reason the agent's rows carry buttons and the customer's do not is what
// this whole page is for - a line that worked is worth keeping, and the way it
// becomes a template is by being taken out of here. The customer's lines are
// context, not material.
//
// Copy is offered on everything our side said, the bot included: a queue
// notice is still text someone might want. Saving is offered on less than
// that, and on exactly what the strip would count - a bubble that offers to
// become a template while mining would never suggest it is the same bug seen
// from the other end.

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  ChatHistoryConversation,
  ChatHistoryMessage,
  ChatLang,
} from "../content/capture/types";
import { isPromotable } from "./mining";
import {
  bubbleLabel,
  chipFor,
  conversationTitle,
  formatBubbleTime,
  sortMessages,
  spansMultipleDays,
  timeRange,
} from "./view";

/** How long a copied bubble says so before going back to its label. */
const COPIED_MS = 1400;

interface TranscriptProps {
  conversation: ChatHistoryConversation;
  /** Why saving is unavailable, or undefined when it is not. */
  blockedReason?: string;
  onPromote: (text: string, lang?: ChatLang) => void;
}

export function Transcript({
  conversation,
  blockedReason,
  onPromote,
}: TranscriptProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const messages = useMemo(
    () => sortMessages(conversation.messages),
    [conversation.messages]
  );
  // Decided once for the whole conversation: either every bubble carries a date
  // or none of them does, so a column of timestamps stays a column.
  const spansDays = useMemo(
    () => spansMultipleDays(conversation.messages),
    [conversation.messages]
  );
  const chips = chipFor(conversation);

  const copy = async (message: ChatHistoryMessage) => {
    try {
      await navigator.clipboard.writeText(message.text);
      window.clearTimeout(timer.current);
      setCopiedId(message.id);
      timer.current = window.setTimeout(() => setCopiedId(null), COPIED_MS);
    } catch (error) {
      // The clipboard can be refused - an unfocused document is enough to do
      // it - and there is nothing to do about it but say so once, in the log.
      console.warn("SJ Wizard: could not copy the message text.", error);
    }
  };

  return (
    <section className="transcript" aria-label="Transcript">
      <header className="transcript__head">
        <h2 className="transcript__title">
          {conversationTitle(conversation.contactNo)}
        </h2>
        {chips.map((chip) => (
          <span key={chip} className="conversation-chip">
            {chip}
          </span>
        ))}
        <span className="transcript__range">{timeRange(messages)}</span>
      </header>

      <div className="transcript__scroll">
        {messages.map((message) => {
          const label = bubbleLabel(message);
          return (
            <article
              key={message.id}
              className={"bubble bubble--" + message.direction}
            >
              <div className="bubble__meta">
                {label && <span className="bubble__label">{label}</span>}
                <span className="bubble__time">
                  {formatBubbleTime(message.ts, spansDays)}
                </span>
              </div>

              <div className="bubble__text">{message.text}</div>

              {message.direction === "agent" && (
                <div className="bubble__actions">
                  <button
                    type="button"
                    className="bubble__action"
                    onClick={() => void copy(message)}
                  >
                    {copiedId === message.id ? "Copied" : "Copy text"}
                  </button>

                  {isPromotable(message) && (
                    <button
                      type="button"
                      className="bubble__action"
                      disabled={blockedReason !== undefined}
                      title={blockedReason}
                      onClick={() => onPromote(message.text, conversation.lang)}
                    >
                      Save as template
                    </button>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}

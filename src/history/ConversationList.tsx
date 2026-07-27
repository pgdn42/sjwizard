// The sidebar: every conversation the capture is still holding, newest first.
//
// A row has to be recognisable at a glance, because the number at the top of it
// is not - nobody remembers a contact number. What identifies a chat is the
// first thing the customer said, so that is the line the row is really built
// around; the queue, the clock and the message count are what narrow it down.

import type { ChatHistoryConversation } from "../content/capture/types";
import { chipFor, conversationTitle, previewLine, timeRange } from "./view";

interface ConversationListProps {
  /** Already ordered - the list draws them as given. */
  conversations: ChatHistoryConversation[];
  /** `contactNo` of the conversation being read. */
  selected: string;
  onSelect: (contactNo: string) => void;
}

export function ConversationList({
  conversations,
  selected,
  onSelect,
}: ConversationListProps) {
  return (
    <nav className="conversation-list" aria-label="Captured conversations">
      {conversations.map((conversation) => {
        // Carried by the selected row alone, below: `aria-current="false"` is a
        // value in its own right - "this is a current item, of another kind" -
        // rather than the absence the other rows mean.
        const isSelected = conversation.contactNo === selected;
        const chips = chipFor(conversation);
        return (
          <button
            key={conversation.contactNo}
            type="button"
            className={
              "conversation-row" + (isSelected ? " conversation-row--selected" : "")
            }
            aria-current={isSelected ? "true" : undefined}
            onClick={() => onSelect(conversation.contactNo)}
          >
            <span className="conversation-row__title">
              {conversationTitle(conversation.contactNo)}
            </span>

            {chips.length > 0 && (
              <span className="conversation-row__chips">
                {chips.map((chip) => (
                  <span key={chip} className="conversation-chip">
                    {chip}
                  </span>
                ))}
              </span>
            )}

            <span className="conversation-row__meta">
              <span>{timeRange(conversation.messages)}</span>
              <span>{messageCount(conversation.messages.length)}</span>
            </span>

            <span className="conversation-row__preview">
              {previewLine(conversation.messages)}
            </span>
          </button>
        );
      })}
    </nav>
  );
}

function messageCount(count: number): string {
  return count === 1 ? "1 message" : count + " messages";
}

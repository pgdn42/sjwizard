// The history page: a list of the conversations the capture has kept, and
// whichever one is selected, read as a transcript.
//
// All the state there is lives here - the storage snapshot and the selected
// conversation - and every rule about what those turn into on screen lives in
// view.ts. The two components below this one are given what to draw and draw
// it. The page holds a whole shift's transcripts at most, so a storage change
// swaps the snapshot whole rather than diffing anything.
//
// The header is one region on purpose: it is where the suggested-templates
// strip goes, above the two panes and across both of them.

import { useEffect, useMemo, useState } from "react";
import { ConversationList } from "./ConversationList";
import { Transcript } from "./Transcript";
import { loadHistorySnapshot, subscribe } from "./storage";
import type { HistorySnapshot } from "./storage";
import { sortConversations } from "./view";

function HistoryApp() {
  // Null until the first read comes back - which is not the same as an empty
  // history, and must not flash the empty state on the way to a full one.
  const [snapshot, setSnapshot] = useState<HistorySnapshot | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    let live = true;

    const read = () => {
      void loadHistorySnapshot().then((next) => {
        if (live) setSnapshot(next);
      });
    };

    read();
    // The capture writes while this page is open, so it follows along: a chat
    // still happening keeps growing in front of whoever is reading it.
    const unsubscribe = subscribe(read);

    return () => {
      live = false;
      unsubscribe();
    };
  }, []);

  const conversations = useMemo(
    () =>
      snapshot
        ? sortConversations(Object.values(snapshot.history.conversations))
        : [],
    [snapshot]
  );

  // The selection follows the list rather than the click: a conversation can
  // expire out from under it mid-read, and the newest one is the right thing
  // to fall back to - it is what the page opens on anyway.
  const current =
    conversations.find(
      (conversation) => conversation.contactNo === selected
    ) ?? conversations[0];

  return (
    <div className="history-page">
      <header className="history-topbar">
        <h1 className="history-title">Chat history</h1>
        {conversations.length > 0 && (
          <span className="history-count">
            {conversations.length === 1
              ? "1 conversation"
              : conversations.length + " conversations"}
          </span>
        )}
      </header>

      {snapshot === null ? (
        <Notice title="Reading stored chats…" />
      ) : snapshot.error ? (
        <Notice
          title="The chat history could not be read"
          body="Storage did not answer. Close this tab and open the history again from the panel."
        />
      ) : conversations.length === 0 ? (
        <Notice
          title="No chats captured yet"
          body="Messages appear here while CXone is open; history clears after ~8 hours"
        />
      ) : (
        <div className="history-body">
          <ConversationList
            conversations={conversations}
            selected={current.contactNo}
            onSelect={setSelected}
          />
          <Transcript key={current.contactNo} conversation={current} />
        </div>
      )}
    </div>
  );
}

/** The page with no transcript in it: loading, empty, or unreadable. */
function Notice({ title, body }: { title: string; body?: string }) {
  return (
    <div className="history-notice">
      <p className="history-notice__title">{title}</p>
      {body && <p className="history-notice__body">{body}</p>}
    </div>
  );
}

export default HistoryApp;

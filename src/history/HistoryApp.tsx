// The history page: a list of the conversations the capture has kept, and
// whichever one is selected, read as a transcript.
//
// All the state there is lives here - the storage snapshot, the selected
// conversation, who is signed in and whichever line is being promoted - and
// every rule about what those turn into on screen lives in view.ts and
// mining.ts. The components below are given what to draw and draw it. The page
// holds a whole shift's transcripts at most, so a storage change swaps the
// snapshot whole rather than diffing anything.
//
// The header is two regions, both above the panes and across both of them: the
// title, and under it the strip of lines this shift kept retyping.
//
// Promotion runs through the panel's own template modal, rendered here as it
// is - same validation, same save, same write to the autocomplete mirror. That
// mirror is also what mining reads to decide a line is already a template, so
// a suggestion saved as it was offered clears itself off the strip through
// storage. A suggestion the agent generalized first - the name taken out, the
// time taken out - no longer reads as the template it became, so the page also
// remembers which suggestions it promoted: every wording of the card, as
// hashes, in this browser only.

import { useEffect, useMemo, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "../services/firebase";
import { ChatTemplateModal } from "../components/ChatTemplateModal";
import type { ChatTemplateData } from "../types";
import type { ChatLang } from "../content/capture/types";
import { ConversationList } from "./ConversationList";
import { SuggestionStrip } from "./SuggestionStrip";
import { Transcript } from "./Transcript";
import { fnv1a } from "./hash";
import { mineSuggestions, normalizeKey, promotionPrefill } from "./mining";
import { loadHistorySnapshot, rememberPromoted, subscribe } from "./storage";
import type { HistorySnapshot } from "./storage";
import { sortConversations } from "./view";

/** A line on its way into the template modal. */
interface Promotion {
  /** The modal's prefill. */
  template: ChatTemplateData;
  /**
   * Every wording of the suggestion the line belongs to, to silence once the
   * save lands - or just the line's own, for a line that is not on the strip,
   * so its cluster cannot climb onto the strip later as if it were new.
   */
  keys: string[];
}

/** Signing in happens in the panel; there is nowhere to do it from here. */
const SIGNED_OUT_HINT = "Open the SJ Wizard panel to sign in";

/**
 * Firebase takes a moment to say who is signed in, and until it has, nobody is
 * signed out - they are unknown. Saying "open the panel to sign in" to an agent
 * who is signed in, for the second the page takes to find out, is a lie the
 * page would rather not tell.
 */
const CHECKING_HINT = "Checking sign-in…";

function HistoryApp() {
  // Null until the first read comes back - which is not the same as an empty
  // history, and must not flash the empty state on the way to a full one.
  const [snapshot, setSnapshot] = useState<HistorySnapshot | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  // Three states, not two: a uid, `null` for resolved-signed-out, and
  // `undefined` for the moment before the first auth callback lands.
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  // The line being promoted. Null is closed.
  const [promotion, setPromotion] = useState<Promotion | null>(null);
  // Hashes of the suggestion keys promoted from this tab. Storage has them too,
  // but a write takes a moment to come back round - and outside the extension
  // it never does - and the card has to go the moment the save lands.
  const [promotedHere, setPromotedHere] = useState<ReadonlySet<string>>(
    () => new Set()
  );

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

  // Reading the transcripts needs no account. Writing a template does, and the
  // sign-in itself lives in the panel - so the page watches the same auth the
  // panel watches, and does nothing about a signed-out one but say so.
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setUserId(user ? user.uid : null);
    });
    return () => unsubscribe();
  }, []);

  // Signing out with the modal open leaves a prefill nobody can save - and the
  // modal itself is already gone, because it needs a uid to render.
  useEffect(() => {
    if (userId === null) setPromotion(null);
  }, [userId]);

  const conversations = useMemo(
    () =>
      snapshot
        ? sortConversations(Object.values(snapshot.history.conversations))
        : [],
    [snapshot]
  );

  // Re-mined from every snapshot, saved templates included: a promotion lands
  // in the mirror, the mirror change re-reads storage, and the line that was
  // just saved is not offered again - nor is any wording of a card that was
  // promoted, however much the template was edited on the way.
  const suggestions = useMemo(() => {
    if (!snapshot) return [];
    const promoted = (key: string) => {
      const hash = fnv1a(key);
      return promotedHere.has(hash) || snapshot.promoted.has(hash);
    };
    return mineSuggestions(snapshot.history, snapshot.mirror, promoted);
  }, [snapshot, promotedHere]);

  // Undefined is what leaves the save buttons alone; both other states disable
  // them, and only one of them blames the agent for it.
  const blockedReason =
    userId === null
      ? SIGNED_OUT_HINT
      : userId === undefined
        ? CHECKING_HINT
        : undefined;

  // Whether the line came off the strip or out of a bubble, if it is a wording
  // of a card on the strip then saving it is taking that card - so the keys are
  // looked up here, once, rather than handed along by whichever button it was.
  const promote = (text: string, lang?: ChatLang) => {
    if (!userId) return;
    const key = normalizeKey(text);
    const suggestion = suggestions.find((candidate) =>
      candidate.variants.some((variant) => variant.key === key)
    );
    setPromotion({
      template: promotionPrefill(text, lang, userId),
      keys: suggestion ? suggestion.variants.map((variant) => variant.key) : [key],
    });
  };

  const silence = (keys: string[]) => {
    if (keys.length === 0) return;
    const hashes = keys.map(fnv1a);
    setPromotedHere((previous) => new Set([...previous, ...hashes]));
    void rememberPromoted(hashes);
  };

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

      {/* What comes back is the wording the agent picked out of the card, which
          for a line said only one way is the card's own. */}
      <SuggestionStrip
        suggestions={suggestions}
        blockedReason={blockedReason}
        onPromote={(variant) => promote(variant.text, variant.lang)}
      />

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
          <Transcript
            key={current.contactNo}
            conversation={current}
            blockedReason={blockedReason}
            onPromote={promote}
          />
        </div>
      )}

      {promotion && userId && (
        <ChatTemplateModal
          isOpen
          onClose={() => setPromotion(null)}
          onSaved={() => silence(promotion.keys)}
          templateToEdit={promotion.template}
          userId={userId}
        />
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

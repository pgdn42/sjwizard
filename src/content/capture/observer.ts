// Watches the CXone transcript and hands what it reads to the store.
//
// The workspace announces nothing. A message arriving, the agent sending one,
// a scroll that re-renders half the list, an interaction switch that throws the
// whole panel away and builds another - all of it is the same thing from here:
// the DOM changed. So this module has one answer to every change, which is to
// read the whole rendered transcript again and hand it over. Everything that
// makes that affordable lives elsewhere: the store dedups, so a replay costs a
// map lookup per row, and the debounce below is what keeps a burst from
// reaching it as a burst.
//
// Two observers, because they watch for different things. The document one is
// looking for the transcript panel itself mounting and unmounting; the panel
// one is looking at the rows inside whichever panel is currently on screen.
//
// Read-only, like the parser: nothing here writes to the page, so nothing here
// can make the workspace re-render and call itself back.

import {
  INTERACTION_SPACE,
  parseRow,
  readContactNo,
  readInteractionQueue,
} from "./parser";
import type { CaptureContext, HistoryStore } from "./store";
import type { ParsedRow } from "./types";

/** The transcript panel. The workspace unmounts it on an interaction switch. */
const PANEL = INTERACTION_SPACE;

/** One per rendered row: the block holding the sender name and the tag button. */
const SENDER_BLOCK = ".placeIcontoRight";

/**
 * How long the transcript has to hold still before a batch is assembled,
 * counted from the last mutation in a burst rather than the first.
 *
 * This is a requirement rather than an optimization. The store reads, edits and
 * writes its whole payload under a lock, so a burst that reached it
 * un-coalesced would queue behind itself - and a re-render of a long chat is a
 * burst of hundreds. Coalescing happens here, before anything is queued.
 */
const DEBOUNCE_MS = 400;

/**
 * Starts capturing the transcript into `store` - the one instance the tab has,
 * because the store's serialization is per-instance and a second one would race
 * the first. Returns a teardown that disconnects both observers and cancels
 * whatever batch was pending.
 */
export function startCapture(store: HistoryStore): () => void {
  /** The panel currently being watched, or null while none is mounted. */
  let panel: Element | null = null;
  let debounceTimer = 0;
  let stopped = false;

  /**
   * One capture cycle: everything the panel is rendering right now, as one
   * batch, against one reading of the page and one reading of the clock.
   *
   * The whole body is wrapped. This runs inside observer callbacks in somebody
   * else's application, and a cycle that failed is a cycle skipped: the
   * transcript re-renders constantly, and the next one brings the same rows
   * back.
   */
  const fire = (): void => {
    if (stopped || !panel) return;
    const root = panel;
    try {
      const rows = collectRows(root);
      // The panel's own disposition block first, because it can only be this
      // conversation's; the rail is the fallback, and it has to be read
      // document-wide because it is not inside the transcript. `root` is
      // passed in rather than looked up, so the flush on detach still reads
      // the panel that is going away and not the one replacing it.
      const queue = readInteractionQueue(document, root);
      const ctx: CaptureContext = {
        // Scoped to the transcript on screen on purpose. Several interactions
        // can be mounted at once, and a document-wide span scan would happily
        // come back with a background one's contact number and file these rows
        // under it. A panel that has not rendered its header yet reads as null,
        // which the store has a synthetic key for.
        contactNo: readContactNo(root),
        // Where it was read travels with it: the store lets a panel read
        // correct a rail guess, and nothing else rewrite a queue it knows.
        queue: queue.queue,
        queueSource: queue.source,
        captureNow: Date.now(),
      };
      // Fire and forget, as the store's contract invites: it absorbs its own
      // read and write failures, and the calls are serialized against each
      // other on the instance rather than by their callers.
      void store.ingestBatch(ctx, rows);
    } catch (error) {
      console.warn("SJ Wizard: chat capture skipped a turn.", error);
    }
  };

  /** Restarts the debounce, so a burst of mutations queues one batch. */
  const schedule = (): void => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(() => {
      debounceTimer = 0;
      fire();
    }, DEBOUNCE_MS);
  };

  const panelObserver = new MutationObserver(schedule);

  const attach = (found: Element): void => {
    panel = found;
    panelObserver.observe(found, { childList: true, subtree: true });
    // Straight to a batch, with no debounce in front of it: the rows already on
    // screen are not going to mutate again, so nothing would ever start one.
    fire();
  };

  /**
   * Lets go of the panel - and takes the batch it was still holding with it.
   *
   * A pending debounce at this point is the last thing the transcript did
   * before it went away, which on an interaction switch is the agent's closing
   * message: dropping it would lose exactly the row nothing is ever going to
   * re-render. The panel is off the page by now but still in memory, so it can
   * be read one final time - and it must be read before the observer is
   * disconnected and `panel` cleared, because `fire` reads both.
   *
   * The teardown path stays flush-free without saying so here: it sets
   * `stopped` first, and `fire` returns on it.
   */
  const detach = (): void => {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = 0;
      fire();
    }
    panelObserver.disconnect();
    panel = null;
  };

  /**
   * The attach state, reconciled against the page. Cheap on purpose - it runs
   * on every batch of mutations anywhere in the document, and all it does is
   * look up an id and compare it with what is already attached. Debouncing it
   * would only delay the scan of a transcript that is already on screen.
   *
   * Everything reachable from here that can fail is wrapped inside `fire`.
   */
  const sync = (): void => {
    if (stopped) return;
    const found = document.querySelector(PANEL);
    if (found === panel) return;
    // Detach first even when a replacement is right there, so a swap can never
    // leave the old subtree observed or the old panel's batch pending.
    if (panel) detach();
    if (found) attach(found);
  };

  const documentObserver = new MutationObserver(sync);

  sync();
  documentObserver.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });

  return () => {
    stopped = true;
    documentObserver.disconnect();
    detach();
  };
}

/**
 * Every row the panel is rendering, in document order - whatever it was that
 * changed. Two reasons it is never just the mutated nodes: dedup is what makes
 * a replay free, so there is nothing to gain by being clever, and the store
 * anchors a conversation with no readable contact number to its first row,
 * which is only stable if a batch always starts at the top of the list.
 *
 * A row is found by its sender block rather than by its wrapper, because the
 * wrappers are named by nothing but MUI build hashes. The block's parent is the
 * row body, which is exactly the element `parseRow` scopes itself to.
 *
 * One warn per call at most, however many rows failed. A transcript that has
 * gone strange is a hundred rows going strange at once, and a line each would
 * bury whatever else the console had to say.
 */
function collectRows(root: Element): ParsedRow[] {
  const rows: ParsedRow[] = [];
  let failed = 0;
  let firstError: unknown = null;

  for (const block of Array.from(root.querySelectorAll(SENDER_BLOCK))) {
    const body = block.parentElement;
    if (!body) continue;
    try {
      const row = parseRow(body);
      if (row) rows.push(row);
    } catch (error) {
      failed += 1;
      if (firstError === null) firstError = error;
    }
  }

  if (failed > 0) {
    const plural = failed === 1 ? "" : "s";
    console.warn(
      `SJ Wizard: skipped ${failed} unreadable chat row${plural}.`,
      firstError
    );
  }
  return rows;
}

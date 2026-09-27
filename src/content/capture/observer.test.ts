// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startCapture } from "./observer";
import type { CaptureContext, HistoryStore } from "./store";
import { createHistoryStore } from "./store";
import type { ChatHistoryStore, ParsedRow } from "./types";
import {
  AGENT_MULTILINE_ROW,
  CHAT_CARD,
  CUSTOMER_ROW,
  EN_DISPOSITION_PANEL,
  HEADER,
  SECOND_CHAT_CARD,
  SELECTED_CHAT_CARD,
  SYSTEM_BEGIN_ROW,
  TRANSCRIPT_PANEL,
  dispositionBlock,
} from "./fixtures";

// The real observer, driven by real mutations to the real workspace markup.
// Only the store is a stand-in: what is under test here is which rows come out
// of a DOM change and when, and what the store then does with a batch is its
// own module's tests' problem.
//
// Two clocks are in play and they are not the same one. MutationObserver
// callbacks are microtasks - `settle()` is what lets them run - while the
// debounce is a timer, which only moves when a test says so. Every case below
// keeps them apart deliberately: settle, assert nothing happened yet, advance.

/** The observer's own debounce, restated so a change to it has to be deliberate. */
const DEBOUNCE_MS = 400;

/** A fixed capture time, so nothing in here reads the wall clock. */
const NOW = Date.UTC(2026, 6, 26, 9, 0, 0);

/** The contact number the transcript fixture's header renders. */
const CONTACT = "709359278306";

/** The queue the one card in the rail carries. */
const QUEUE = "SJ_CI_EN_App";

interface Batch {
  ctx: CaptureContext;
  rows: ParsedRow[];
}

/**
 * A `HistoryStore` that only remembers what it was handed. Its `ingestBatch`
 * records synchronously, before any await, so a batch is visible the moment the
 * observer fires rather than a microtask later.
 */
const fakeStore = () => {
  const batches: Batch[] = [];
  const store: HistoryStore = {
    ingestBatch: vi.fn(async (ctx: CaptureContext, rows: ParsedRow[]) => {
      batches.push({ ctx, rows });
    }),
    pruneExpired: vi.fn(async () => {}),
  };
  return { store, batches };
};

/** The left rail, holding the single webchat the queue is read off. */
const RAIL = `<div class="rail">${CHAT_CARD}</div>`;

/** A transcript panel built from the fixture's own pieces. */
const panelHtml = (contactNo: string, ...rows: string[]): string =>
  `<div class="MuiBox-root css-18vl464" data-testid="interaction-space" id="interaction-space">
    ${HEADER.replace(`#${CONTACT}`, `#${contactNo}`)}
    <div class="MuiBox-root css-1kwf7iw" aria-live="polite">${rows.join("\n")}</div>
  </div>`;

/**
 * A second interaction, mounted behind the one on screen and rendered ahead of
 * it in document order. Its contact number is the one a document-wide span scan
 * would come back with, which is the whole point of it.
 */
const BACKGROUND_PANEL = `<div class="MuiBox-root css-0" id="elevated-tab-panel-111111111111" role="tabpanel">
  ${HEADER.replace(`#${CONTACT}`, "#111111111111")}
</div>`;

const query = <T extends Element>(selector: string): T => {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`test: missing element ${selector}`);
  return el;
};

/**
 * The workspace, as much of it as the capture ever reads. Anything in
 * `beforeWorkspace` is rendered ahead of the transcript, which is where a
 * background interaction sits.
 */
const mountPage = (panel: string, ...beforeWorkspace: string[]): void => {
  document.body.innerHTML = [
    RAIL,
    ...beforeWorkspace,
    `<div id="workspace">${panel}</div>`,
  ].join("\n");
};

const workspace = (): Element => query("#workspace");

/** Swaps the whole transcript out for another, the way an interaction switch does. */
const swapPanel = (panel: string): void => {
  workspace().innerHTML = panel;
};

const removePanel = (): void => {
  workspace().innerHTML = "";
};

/** The aria-live region rows are appended to, inside whichever panel is mounted. */
const messageList = (): Element => query('#interaction-space [aria-live="polite"]');

const rowNode = (html: string): Element => {
  const host = document.createElement("div");
  host.innerHTML = html;
  const row = host.firstElementChild;
  if (!row) throw new Error("fixture rendered no row");
  return row;
};

const appendRow = (html: string): Element => {
  const row = rowNode(html);
  messageList().append(row);
  return row;
};

/** The customer row, saying something else - so a batch can be told by its texts. */
const customerRow = (text: string): string =>
  CUSTOMER_ROW.replace("Can I speak to a person?", text);

const BEGIN_TEXT = "__Begin Livechat Conversation__";
const CUSTOMER_TEXT = "Can I speak to a person?";
const AGENT_TEXT =
  "Hello, you are chatting with Daniel.\nDo you have a booking number I can look at?";

/**
 * Lets the observers see what just happened: MutationObserver delivers on a
 * microtask, not a timer, so it runs on its own as soon as the test yields.
 */
const settle = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

let stop: (() => void) | null = null;

const start = (store: HistoryStore): void => {
  stop = startCapture(store);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  document.body.innerHTML = "";
});

afterEach(() => {
  stop?.();
  stop = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("startCapture", () => {
  it("ingests the whole rendered transcript as soon as it attaches", async () => {
    const { store, batches } = fakeStore();
    mountPage(TRANSCRIPT_PANEL);

    start(store);

    // No debounce in front of the first batch: the rows already on screen are
    // not going to mutate again, so nothing would ever start one.
    expect(batches).toHaveLength(1);
    expect(batches[0].ctx).toEqual({
      contactNo: CONTACT,
      queue: QUEUE,
      queueSource: "rail",
      captureNow: NOW,
    });
    expect(batches[0].rows.map((row) => row.text)).toEqual([
      BEGIN_TEXT,
      CUSTOMER_TEXT,
    ]);
  });

  it("attaches to a transcript that mounts after it started", async () => {
    const { store, batches } = fakeStore();
    mountPage("");

    start(store);
    expect(batches).toHaveLength(0);

    swapPanel(TRANSCRIPT_PANEL);
    await settle();

    expect(batches).toHaveLength(1);
    expect(batches[0].ctx.contactNo).toBe(CONTACT);
  });

  it("reads the contact number off the transcript it attached to", async () => {
    const { store, batches } = fakeStore();
    // The background interaction is rendered first, so its header is the one a
    // scan of the whole document would answer with.
    mountPage(TRANSCRIPT_PANEL, BACKGROUND_PANEL);

    start(store);

    expect(batches[0].ctx.contactNo).toBe(CONTACT);
  });

  it("waits for the transcript to settle, then ingests once", async () => {
    const { store, batches } = fakeStore();
    mountPage(TRANSCRIPT_PANEL);
    start(store);

    appendRow(customerRow("first"));
    await settle();
    vi.advanceTimersByTime(DEBOUNCE_MS - 100);
    appendRow(customerRow("second"));
    await settle();
    appendRow(customerRow("third"));
    await settle();

    // The timer restarts on every burst, so nothing has fired 100 ms after the
    // debounce would have run out had it been counted from the first append.
    vi.advanceTimersByTime(DEBOUNCE_MS - 100);
    expect(batches).toHaveLength(1);

    vi.advanceTimersByTime(100);
    expect(batches).toHaveLength(2);
    expect(batches[1].rows.map((row) => row.text)).toEqual([
      BEGIN_TEXT,
      CUSTOMER_TEXT,
      "first",
      "second",
      "third",
    ]);
  });

  it("ingests the whole list in document order, not just what changed", async () => {
    const { store, batches } = fakeStore();
    mountPage(TRANSCRIPT_PANEL);
    start(store);

    // A re-render: every row replaced by an equal one, plus the agent's reply.
    messageList().innerHTML = [
      SYSTEM_BEGIN_ROW,
      CUSTOMER_ROW,
      AGENT_MULTILINE_ROW,
    ].join("\n");
    await settle();
    vi.advanceTimersByTime(DEBOUNCE_MS);

    expect(batches).toHaveLength(2);
    expect(batches[1].rows.map((row) => row.text)).toEqual([
      BEGIN_TEXT,
      CUSTOMER_TEXT,
      AGENT_TEXT,
    ]);
  });

  it("re-attaches when the transcript is swapped for another interaction", async () => {
    const { store, batches } = fakeStore();
    mountPage(TRANSCRIPT_PANEL);
    start(store);

    swapPanel(panelHtml("444444444444", customerRow("hej")));
    await settle();

    expect(batches).toHaveLength(2);
    expect(batches[1].ctx.contactNo).toBe("444444444444");
    expect(batches[1].rows.map((row) => row.text)).toEqual(["hej"]);

    appendRow(customerRow("och hej igen"));
    await settle();
    vi.advanceTimersByTime(DEBOUNCE_MS);

    // One batch, not two: the swap left exactly one subtree observer behind.
    expect(batches).toHaveLength(3);
    expect(batches[2].rows.map((row) => row.text)).toEqual(["hej", "och hej igen"]);
  });

  it("stops watching the transcript it was detached from", async () => {
    const { store, batches } = fakeStore();
    mountPage(TRANSCRIPT_PANEL);
    start(store);

    const detached = query("#interaction-space");
    swapPanel(panelHtml("444444444444", customerRow("hej")));
    await settle();
    expect(batches).toHaveLength(2);

    // The old panel is off the page but still in memory, and CXone is free to
    // keep writing to it on its way out.
    detached.querySelector('[aria-live="polite"]')?.append(rowNode(CUSTOMER_ROW));
    await settle();
    vi.advanceTimersByTime(DEBOUNCE_MS);

    expect(batches).toHaveLength(2);
  });

  it("ingests the batch the transcript was still holding when it went away", async () => {
    const { store, batches } = fakeStore();
    mountPage(TRANSCRIPT_PANEL);
    start(store);

    appendRow(customerRow("first"));
    await settle();
    vi.advanceTimersByTime(DEBOUNCE_MS - 100);

    // The interaction is closed while the debounce is still counting. The panel
    // is off the page by now but still in memory, and the row it is holding is
    // the last thing that chat did - nothing is ever going to re-render it.
    removePanel();
    await settle();

    expect(batches).toHaveLength(2);
    expect(batches[1].rows.map((row) => row.text)).toEqual([
      BEGIN_TEXT,
      CUSTOMER_TEXT,
      "first",
    ]);

    // Flushed, not rescheduled: the timer it was waiting on is gone.
    vi.advanceTimersByTime(DEBOUNCE_MS);
    expect(batches).toHaveLength(2);
  });

  it("skips a row it cannot read and stores the rest of the batch", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { store, batches } = fakeStore();
    mountPage(
      panelHtml(CONTACT, SYSTEM_BEGIN_ROW, CUSTOMER_ROW, AGENT_MULTILINE_ROW)
    );

    // A row that answers a question about itself by throwing. Nothing in the
    // workspace does this today; the point is that one row can never take the
    // batch - or the observer - down with it.
    const rows = Array.from(messageList().children);
    Object.defineProperty(rows[1], "querySelectorAll", {
      value: () => {
        throw new Error("row is unreadable");
      },
    });

    start(store);

    expect(batches).toHaveLength(1);
    expect(batches[0].rows.map((row) => row.text)).toEqual([
      BEGIN_TEXT,
      AGENT_TEXT,
    ]);
    // One line per fire, however many rows failed - never one per row.
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/^SJ Wizard:/);
  });

  it("stops for good when it is torn down", async () => {
    const { store, batches } = fakeStore();
    mountPage(TRANSCRIPT_PANEL);
    start(store);
    expect(batches).toHaveLength(1);

    stop?.();
    stop = null;

    appendRow(customerRow("after the teardown"));
    await settle();
    vi.advanceTimersByTime(DEBOUNCE_MS);
    swapPanel(panelHtml("444444444444", CUSTOMER_ROW));
    await settle();

    expect(batches).toHaveLength(1);
  });
});

describe("startCapture, reading the queue", () => {
  // promotion-3 / gap-3: with two webchats assigned and no card marked, the
  // rail cannot say which one is on screen, and the queue used to come out "".
  it("reads the queue from the interaction on screen with two webchats in the rail", () => {
    const { store, batches } = fakeStore();
    document.body.innerHTML = `
      <div class="rail">${CHAT_CARD}${SECOND_CHAT_CARD}</div>
      <div id="workspace">${EN_DISPOSITION_PANEL}</div>`;

    start(store);

    expect(batches[0].ctx).toMatchObject({
      contactNo: CONTACT,
      queue: QUEUE,
      queueSource: "panel",
    });
  });

  // promotion-5: a panel that mounts while the rail still marks the previous
  // interaction's card used to be filed under that card's queue for good.
  it("corrects a stale rail read once the interaction's own queue renders", async () => {
    const cells: { [key: string]: unknown } = {};
    const store = createHistoryStore({
      get: async (key) => ({ [key]: structuredClone(cells[key]) }),
      set: async (items) => {
        Object.assign(cells, items);
      },
    });
    const drain = async (): Promise<void> => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    };

    // The rail still marks the Swedish chat the agent just left.
    document.body.innerHTML = `
      <div class="rail">${SELECTED_CHAT_CARD}${CHAT_CARD}</div>
      <div id="workspace">${panelHtml("444444444444", customerRow("hello there"))}</div>`;
    start(store);
    await drain();

    const stored = () =>
      (cells["sjw:chatHistory"] as ChatHistoryStore).conversations["444444444444"];
    expect(stored()).toMatchObject({ queue: "SJ_CI_SE_App", lang: "se" });

    // The disposition block renders a beat later, inside the interaction.
    query("#interaction-space").insertAdjacentHTML(
      "beforeend",
      dispositionBlock("SJ_CI_EN_App")
    );
    await settle();
    vi.advanceTimersByTime(DEBOUNCE_MS);
    await drain();

    expect(stored()).toMatchObject({
      queue: "SJ_CI_EN_App",
      queueSource: "panel",
      lang: "en",
    });
  });
});

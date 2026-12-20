// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type {
  ChatHistoryConversation,
  ChatHistoryMessage,
} from "../content/capture/types";
import type { Session, TemplateDraft } from "../panel/ports";
import type { ListModuleId } from "../panel/fields";
import type { HistorySnapshot } from "./storage";

// The page end to end, from the strip's Save to the strip without that card:
// the real modal and the real miner, with the panel's storage and the history's
// swapped for stand-ins. What is pinned is that a suggestion the agent edits
// before saving still leaves the strip - that what the page remembers about it
// is a hash, never the line - and that the template goes where the panel keeps
// its own, and nowhere else.

const LINE = "Tack Anna, jag har nu bokat om din resa till 14:05.";
const GENERALIZED = "Jag har nu bokat om din resa.";

const at = (minute: number): number => new Date(2026, 6, 27, 9, minute).getTime();

function agentSaid(text: string, minute: number): ChatHistoryMessage {
  return { id: minute + ":" + text.slice(0, 12), direction: "agent", senderName: "Kim", text, ts: at(minute) };
}

function conversation(contactNo: string, messages: ChatHistoryMessage[]): ChatHistoryConversation {
  return { contactNo, queue: "SJ_CI_SE_App", lang: "se", firstSeenAt: at(0), lastSeenAt: at(60), messages };
}

const snapshot: HistorySnapshot = {
  history: {
    version: 1,
    conversations: {
      "600120045301": conversation("600120045301", [
        agentSaid(LINE, 1),
        agentSaid(LINE, 2),
        agentSaid(LINE, 3),
      ]),
    },
  },
  mirror: { updatedAt: "", templates: [] },
  promoted: new Set(),
  error: false,
};

const rememberPromoted = vi.fn<(...args: unknown[]) => Promise<void>>(async () => {});
vi.mock("./storage", () => ({
  loadHistorySnapshot: async () => snapshot,
  subscribe: () => () => {},
  rememberPromoted: (...args: unknown[]) => rememberPromoted(...args),
}));
// The modal can write to Firestore by itself. From this page it must not.
const firestore = vi.hoisted(() => ({
  addDocument: vi.fn(),
  updateDocument: vi.fn(),
  deleteDocument: vi.fn(),
}));
vi.mock("../services/firestoreService", () => firestore);
vi.mock("../sync/autocompleteBridge", () => ({
  upsertTemplateInMirror: vi.fn(async () => {}),
}));

import HistoryApp from "./HistoryApp";
import { fnv1a } from "./hash";
import { normalizeKey } from "./mining";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

const addTemplate = vi.fn<(list: ListModuleId, template: TemplateDraft) => Promise<string>>();
let tellSession: (session: Session | null) => void;
const backend = {
  watchSession: (onSession: (session: Session | null) => void) => {
    tellSession = onSession;
    return () => {};
  },
  addTemplate,
};
const signedInAs = (uid: string) => act(async () => tellSession({ uid, email: null }));

beforeEach(async () => {
  rememberPromoted.mockClear();
  addTemplate.mockReset();
  addTemplate.mockImplementation(async () => "new-id");
  vi.stubGlobal("alert", vi.fn());
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(createElement(HistoryApp, { backend }));
  });
});

afterEach(() => {
  expect(firestore.addDocument).not.toHaveBeenCalled();
  act(() => root?.unmount());
  host?.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function typeInto(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function click(el: Element) {
  await act(async () => {
    (el as HTMLElement).click();
  });
}

const strip = () => document.querySelector(".suggestions");

/** Opens the modal from `opener`, generalizes the line, names it and saves. */
async function promoteGeneralized(opener: Element) {
  await click(opener);
  const label = document.querySelector<HTMLInputElement>('.modal-content input[type="text"]')!;
  const content = document.querySelector<HTMLTextAreaElement>(".modal-content textarea")!;
  expect(content.value).toBe(LINE);
  await typeInto(content, GENERALIZED);
  await typeInto(label, "Ombokad");
  const save = [...document.querySelectorAll(".modal-content button")].find(
    (b) => b.textContent === "Save"
  )!;
  await click(save);
}

const saveButtons = () =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].filter(
    (b) => b.matches(".suggestion__save") || b.textContent === "Save as template"
  );

describe("HistoryApp: whose template it is", () => {
  it("cannot save before that is known, and can afterwards", async () => {
    expect(saveButtons().length).toBeGreaterThan(1);
    expect(saveButtons().every((b) => b.disabled)).toBe(true);
    expect(saveButtons()[0].title).toMatch(/checking/i);

    await signedInAs("u1");

    expect(saveButtons().every((b) => !b.disabled)).toBe(true);
  });

  it.each(["u1", "local"])("saves a chat template for the panel's user, %s", async (uid) => {
    await signedInAs(uid);

    await promoteGeneralized(document.querySelector(".suggestion__save")!);

    expect(addTemplate.mock.calls).toEqual([
      ["chat", expect.objectContaining({ labelSE: "Ombokad", contentSE: GENERALIZED, ownerId: uid })],
    ]);
  });
});

describe("HistoryApp: a promoted suggestion leaves the strip", () => {
  beforeEach(() => signedInAs("u1"));

  it("clears the card as soon as an edited promotion saves", async () => {
    expect(strip()).not.toBeNull();

    await promoteGeneralized(document.querySelector(".suggestion__save")!);

    expect(addTemplate).toHaveBeenCalledTimes(1);
    expect(strip()).toBeNull();
  });

  it("remembers the card as hashes of its keys, never as its text", async () => {
    await promoteGeneralized(document.querySelector(".suggestion__save")!);

    expect(rememberPromoted).toHaveBeenCalledTimes(1);
    const [hashes] = rememberPromoted.mock.calls[0] as [string[]];
    expect(hashes).toEqual([fnv1a(normalizeKey(LINE))]);
    expect(JSON.stringify(rememberPromoted.mock.calls)).not.toMatch(/Anna|resa/);
  });

  it("clears the card when its line is saved from a transcript bubble", async () => {
    const bubbleSave = [...document.querySelectorAll(".bubble__action")].find(
      (b) => b.textContent === "Save as template"
    )!;

    await promoteGeneralized(bubbleSave);

    expect(strip()).toBeNull();
  });

  it("keeps the card when the save fails", async () => {
    addTemplate.mockRejectedValueOnce(new Error("full"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    await promoteGeneralized(document.querySelector(".suggestion__save")!);

    expect(rememberPromoted).not.toHaveBeenCalled();
    expect(strip()).not.toBeNull();
  });
});

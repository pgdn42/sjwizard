// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ChatTemplateData } from "../types";
import type {
  AssistConfig,
  RephraseRequest,
  RephraseResult,
  SjRagClient,
} from "../assist/types";

// The sj-rag helpers on the template form, driven through the DOM. Firestore,
// the autocomplete mirror, the stored config and the client are all fakes: the
// client hands back promises the test settles by hand, so each test decides
// what the form looks like when an answer lands.
const addDocument = vi.fn<(...args: unknown[]) => Promise<string>>(async () => "new-id");
const updateDocument = vi.fn<(...args: unknown[]) => Promise<void>>(async () => {});
vi.mock("../services/firestoreService", () => ({
  addDocument: (...args: unknown[]) => addDocument(...args),
  updateDocument: (...args: unknown[]) => updateDocument(...args),
  deleteDocument: vi.fn(async () => {}),
}));
vi.mock("../sync/autocompleteBridge", () => ({
  upsertTemplateInMirror: vi.fn(async () => {}),
}));

const CONFIG: AssistConfig = { baseUrl: "https://rag.example.ts.net", apiKey: "k" };

let storedConfig: AssistConfig | null = null;
let hostGranted = false;
const requestHostPermission = vi.fn<(baseUrl: string) => Promise<boolean>>();
vi.mock("../sync/assistConfig", () => ({
  getAssistConfig: async () => storedConfig,
  hasHostPermission: async () => hostGranted,
  requestHostPermission: (baseUrl: string) => requestHostPermission(baseUrl),
  subscribeAssistConfig: () => () => {},
  subscribePermissions: () => () => {},
}));

/** One rephrase the modal sent, waiting for the test to answer it. */
interface Sent {
  request: RephraseRequest;
  resolve(text: string): void;
  reject(error: unknown): void;
}
let sent: Sent[] = [];
const rephrase = vi.fn(
  (request: RephraseRequest) =>
    new Promise<RephraseResult>((resolve, reject) => {
      sent.push({
        request,
        resolve: (text) => resolve({ text, timing: { totalMs: 1 } }),
        reject,
      });
    })
);
const fakeClient = { rephrase } as unknown as SjRagClient;
vi.mock("../assist/sjRagClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../assist/sjRagClient")>();
  return { ...actual, createSjRagClient: () => fakeClient };
});

import { ChatTemplateModal } from "./ChatTemplateModal";
import { AssistError } from "../assist/sjRagClient";
import { promotionPrefill } from "../history/mining";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let alertSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  storedConfig = CONFIG;
  hostGranted = true;
  sent = [];
  rephrase.mockClear();
  requestHostPermission.mockReset();
  addDocument.mockReset();
  addDocument.mockImplementation(async () => "new-id");
  updateDocument.mockClear();
  alertSpy = vi.fn();
  vi.stubGlobal("alert", alertSpy);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Lets every pending promise chain run: config read, permission check. */
async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function render(template: ChatTemplateData | null, isOpen = true) {
  if (!root) {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  }
  await act(async () => {
    root!.render(
      createElement(ChatTemplateModal, {
        isOpen,
        onClose: () => {},
        templateToEdit: template,
        userId: "u1",
      })
    );
  });
  await flush();
}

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

function fields() {
  const inputs = document.querySelectorAll<HTMLInputElement>(
    '.modal-content input[type="text"]'
  );
  const areas = document.querySelectorAll<HTMLTextAreaElement>(
    ".modal-content textarea"
  );
  return {
    labelSE: inputs[0],
    labelEN: inputs[2],
    contentSE: areas[0],
    contentEN: areas[1],
  };
}

function button(text: string): HTMLButtonElement {
  const found = [...document.querySelectorAll("button")].find(
    (b) => b.textContent === text
  );
  if (!found) throw new Error("no button: " + text);
  return found;
}

const queryButton = (text: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent === text) ?? null;

/** The two Polish buttons share their text; the title says which side. */
const polish = (lang: "Swedish" | "English") =>
  document.querySelector<HTMLButtonElement>(`button[title="Polish the ${lang} content with sj-rag"]`);

async function click(el: HTMLElement) {
  await act(async () => {
    el.click();
  });
}

async function answer(index: number, text: string) {
  await act(async () => sent[index].resolve(text));
  await flush();
}

async function fail(index: number, error: unknown) {
  await act(async () => sent[index].reject(error));
  await flush();
}

const bothSides = (): ChatTemplateData => ({
  labelSE: "Väntan",
  contentSE: "Tack för att du väntade.",
  labelEN: "",
  contentEN: "",
  visibility: "private",
  ownerId: "u1",
  completeWhole: false,
  triggersSE: [],
  triggersEN: [],
});

describe("ChatTemplateModal helpers: when they are offered", () => {
  it("shows nothing when no sj-rag server is set up", async () => {
    storedConfig = null;
    await render(bothSides());

    expect(polish("Swedish")).toBeNull();
    expect(queryButton("Fill EN from SE")).toBeNull();
    expect(queryButton("Grant access")).toBeNull();
  });

  it("offers Grant access instead of the helpers while Chrome has not granted the host", async () => {
    hostGranted = false;
    let settle: (granted: boolean) => void = () => {};
    requestHostPermission.mockImplementation(
      () => new Promise<boolean>((resolve) => (settle = resolve))
    );
    await render(bothSides());

    expect(polish("Swedish")).toBeNull();
    const grant = button("Grant access");

    // The request has to be made inside the click itself, before anything
    // awaits, or Chrome refuses to prompt.
    act(() => grant.click());
    expect(requestHostPermission).toHaveBeenCalledWith(CONFIG.baseUrl);

    await act(async () => settle(true));
    await flush();
    expect(queryButton("Grant access")).toBeNull();
    expect(polish("Swedish")).not.toBeNull();
  });

  it("hides the helpers from someone else's template, whose fields are read-only", async () => {
    await render({ ...bothSides(), id: "doc-1", ownerId: "someone-else" });

    expect(polish("Swedish")).toBeNull();
    expect(queryButton("Fill EN from SE")).toBeNull();
  });

  it("enables Polish and Fill only for a side with content", async () => {
    await render(bothSides());

    expect(polish("Swedish")!.disabled).toBe(false);
    expect(polish("English")!.disabled).toBe(true);
    expect(button("Fill EN from SE").disabled).toBe(false);
    expect(button("Fill SE from EN").disabled).toBe(true);
  });
});

describe("ChatTemplateModal helpers: Polish", () => {
  it("polishes one side's content in that side's language", async () => {
    await render(bothSides());

    await click(polish("Swedish")!);
    expect(rephrase).toHaveBeenCalledTimes(1);
    expect(sent[0].request).toMatchObject({
      text: "Tack för att du väntade.",
      target: "sv",
      style: "polish",
    });

    await answer(0, "Tack för att du väntat!");
    expect(fields().contentSE.value).toBe("Tack för att du väntat!");
    expect(fields().labelSE.value).toBe("Väntan");
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it("works on a history-page promotion, which has no id yet", async () => {
    const line = "Could you send the booking number?";
    await render(promotionPrefill(line, "en", "u1"));

    await click(polish("English")!);
    expect(sent[0].request).toMatchObject({ text: line, target: "en" });
    await answer(0, "Could you send me the booking number?");
    expect(fields().contentEN.value).toBe("Could you send me the booking number?");
  });

  it("drops the answer and says so when the text was edited while it was out", async () => {
    await render(bothSides());

    await click(polish("Swedish")!);
    await typeInto(fields().contentSE, "Tack för att du väntade så länge.");
    await answer(0, "Tack för att du väntat!");

    expect(alertSpy).toHaveBeenCalledWith("Text changed while polishing — try again");
    expect(fields().contentSE.value).toBe("Tack för att du väntade så länge.");
  });

  it("alerts the server's error and changes nothing", async () => {
    await render(bothSides());

    await click(polish("Swedish")!);
    await fail(0, new AssistError({ kind: "unreachable", message: "Can't reach sj-rag." }));

    expect(alertSpy).toHaveBeenCalledWith("Can't reach sj-rag.");
    expect(fields().contentSE.value).toBe("Tack för att du väntade.");
    // And the helpers are free again.
    expect(polish("Swedish")!.disabled).toBe(false);
  });
});

describe("ChatTemplateModal helpers: Fill", () => {
  it("sends the label too, with the button-label instruction", async () => {
    await render(bothSides());

    await click(button("Fill EN from SE"));
    expect(rephrase).toHaveBeenCalledTimes(2);
    const byText = (text: string) => sent.find((s) => s.request.text === text)!;
    expect(byText("Tack för att du väntade.").request).toMatchObject({ target: "en" });
    expect(byText("Tack för att du väntade.").request.instruction).toBeUndefined();
    expect(byText("Väntan").request).toMatchObject({
      target: "en",
      instruction: "This is a short button label; keep it to a few words.",
    });

    await act(async () => {
      byText("Väntan").resolve("Waiting");
      byText("Tack för att du väntade.").resolve("Thanks for waiting.");
    });
    await flush();

    expect(fields().labelEN.value).toBe("Waiting");
    expect(fields().contentEN.value).toBe("Thanks for waiting.");
  });

  it("skips the label call when the source label is empty", async () => {
    await render(promotionPrefill("Tack för att du väntade.", "se", "u1"));
    await typeInto(fields().labelEN, "Waiting");

    await click(button("Fill EN from SE"));
    expect(rephrase).toHaveBeenCalledTimes(1);
    expect(sent[0].request).toMatchObject({ text: "Tack för att du väntade.", target: "en" });

    await answer(0, "Thanks for waiting.");
    expect(fields().contentEN.value).toBe("Thanks for waiting.");
    // The target label is left as the agent had it.
    expect(fields().labelEN.value).toBe("Waiting");
  });

  it("applies nothing when one of the two calls fails", async () => {
    await render(bothSides());

    await click(button("Fill EN from SE"));
    const content = sent.find((s) => s.request.text === "Tack för att du väntade.")!;
    const label = sent.find((s) => s.request.text === "Väntan")!;

    await act(async () => content.resolve("Thanks for waiting."));
    await act(async () =>
      label.reject(new AssistError({ kind: "server", message: "sj-rag failed.", status: 502 }))
    );
    await flush();

    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy).toHaveBeenCalledWith("sj-rag failed.");
    expect(fields().contentEN.value).toBe("");
    expect(fields().labelEN.value).toBe("");
  });

  it("calls off the other request when one fails", async () => {
    await render(bothSides());

    await click(button("Fill EN from SE"));
    const content = sent.find((s) => s.request.text === "Tack för att du väntade.")!;
    const label = sent.find((s) => s.request.text === "Väntan")!;
    await act(async () =>
      label.reject(new AssistError({ kind: "timeout", message: "Too slow." }))
    );
    await flush();

    expect(content.request.signal?.aborted).toBe(true);
  });

  it("asks before overwriting what the agent typed into the target while it was out", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    await render(promotionPrefill("Tack för att du väntade.", "se", "u1"));

    await click(button("Fill EN from SE"));
    // Empty at the click; filled in by the time the answer lands.
    await typeInto(fields().contentEN, "Thank you!");
    await answer(0, "Thanks for waiting.");

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(String(confirmSpy.mock.calls[0][0])).toMatch(/English content/);
    expect(fields().contentEN.value).toBe("Thank you!");
  });

  it("overwrites once the agent confirms", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await render({ ...bothSides(), labelEN: "Wait", contentEN: "Thank you!" });

    await click(button("Fill EN from SE"));
    await act(async () => {
      sent.find((s) => s.request.text === "Väntan")!.resolve("Waiting");
      sent.find((s) => s.request.text === "Tack för att du väntade.")!.resolve("Thanks for waiting.");
    });
    await flush();

    expect(fields().labelEN.value).toBe("Waiting");
    expect(fields().contentEN.value).toBe("Thanks for waiting.");
  });

  it("does not ask when the target side is empty", async () => {
    const confirmSpy = vi.spyOn(window, "confirm");
    await render(promotionPrefill("Tack för att du väntade.", "se", "u1"));

    await click(button("Fill EN from SE"));
    await answer(0, "Thanks for waiting.");

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(fields().contentEN.value).toBe("Thanks for waiting.");
  });
});

describe("ChatTemplateModal helpers: closing and locking", () => {
  it("aborts on close and drops an answer that lands after a reopen", async () => {
    const template = bothSides();
    await render(template);

    await click(polish("Swedish")!);
    await render(template, false);
    expect(sent[0].request.signal?.aborted).toBe(true);

    await render(template, true);
    // The fake ignores the abort and answers anyway, as a slow network might.
    await answer(0, "Tack för att du väntat!");

    expect(fields().contentSE.value).toBe("Tack för att du väntade.");
    expect(alertSpy).not.toHaveBeenCalled();
    expect(polish("Swedish")!.disabled).toBe(false);
  });

  it("says nothing when the call it closed on rejects as aborted", async () => {
    const template = bothSides();
    await render(template);

    await click(polish("Swedish")!);
    await render(template, false);
    await fail(0, new AssistError({ kind: "aborted", message: "Stopped." }));

    expect(alertSpy).not.toHaveBeenCalled();
  });

  it("locks the helpers while a save is in flight", async () => {
    let resolveAdd: (id: string) => void = () => {};
    addDocument.mockImplementation(
      () => new Promise<string>((resolve) => (resolveAdd = resolve))
    );
    await render(bothSides());

    await click(button("Save"));
    expect(polish("Swedish")!.disabled).toBe(true);
    expect(button("Fill EN from SE").disabled).toBe(true);

    // Even a click that gets through sends nothing.
    await act(async () => polish("Swedish")!.click());
    expect(rephrase).not.toHaveBeenCalled();

    await act(async () => resolveAdd("doc1"));
  });

  it("locks Save, Delete and the other helpers while a helper call is out", async () => {
    await render({ ...bothSides(), id: "doc-1", labelEN: "Wait", contentEN: "Thanks." });

    await click(polish("Swedish")!);
    expect(button("Save").disabled).toBe(true);
    expect(button("Delete").disabled).toBe(true);
    expect(polish("English")!.disabled).toBe(true);
    expect(button("Fill SE from EN").disabled).toBe(true);
    expect(button("Polishing…")).toBe(polish("Swedish"));

    await act(async () => button("Save").click());
    expect(updateDocument).not.toHaveBeenCalled();

    await answer(0, "Tack för att du väntat!");
    expect(button("Save").disabled).toBe(false);
    expect(button("Delete").disabled).toBe(false);
  });
});

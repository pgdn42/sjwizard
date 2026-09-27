// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ChatTemplateData } from "../types";

// The modal is driven through the DOM the way an agent drives it, with
// Firestore and the autocomplete mirror swapped for spies: what is under test
// is what the modal lets through, and what it sends when it does.
const addDocument = vi.fn<(...args: unknown[]) => Promise<string>>(async () => "new-id");
const updateDocument = vi.fn<(...args: unknown[]) => Promise<void>>(async () => {});
const deleteDocument = vi.fn<(...args: unknown[]) => Promise<void>>(async () => {});
vi.mock("../services/firestoreService", () => ({
  addDocument: (...args: unknown[]) => addDocument(...args),
  updateDocument: (...args: unknown[]) => updateDocument(...args),
  deleteDocument: (...args: unknown[]) => deleteDocument(...args),
}));
vi.mock("../sync/autocompleteBridge", () => ({
  upsertTemplateInMirror: vi.fn(async () => {}),
}));

import { ChatTemplateModal } from "./ChatTemplateModal";
import { promotionPrefill } from "../history/mining";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let alertSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  addDocument.mockReset();
  addDocument.mockImplementation(async () => "new-id");
  updateDocument.mockReset();
  updateDocument.mockImplementation(async () => {});
  deleteDocument.mockReset();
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

interface MountOptions {
  template: ChatTemplateData | null;
  onClose?: () => void;
  onSaved?: (id: string) => void;
}

async function mount({ template, onClose = () => {}, onSaved }: MountOptions) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      createElement(ChatTemplateModal, {
        isOpen: true,
        onClose,
        onSaved,
        templateToEdit: template,
        userId: "u1",
      })
    );
  });
}

/** Sets a controlled field's value the way typing does, so React sees it. */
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

/** The form's fields, in the order they are drawn. */
function fields() {
  const inputs = document.querySelectorAll<HTMLInputElement>(
    '.modal-content input[type="text"]'
  );
  const areas = document.querySelectorAll<HTMLTextAreaElement>(
    ".modal-content textarea"
  );
  return {
    labelSE: inputs[0],
    triggersSE: inputs[1],
    labelEN: inputs[2],
    triggersEN: inputs[3],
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

async function click(el: HTMLElement) {
  await act(async () => {
    el.click();
  });
}

const overlay = () => document.querySelector<HTMLElement>(".modal-overlay")!;

/** A real backdrop click: pressed and released on the overlay itself. */
async function clickBackdrop() {
  await act(async () => {
    overlay().dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    overlay().dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    overlay().dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

const blank = (): ChatTemplateData => ({
  labelSE: "",
  contentSE: "",
  labelEN: "",
  contentEN: "",
  visibility: "private",
  ownerId: "u1",
  completeWhole: false,
  triggersSE: [],
  triggersEN: [],
});

describe("ChatTemplateModal: what a template has to have", () => {
  it("saves an English-only promotion with the Swedish side left empty", async () => {
    const line = "Is there anything else I can help you with today?";
    await mount({ template: promotionPrefill(line, "en", "u1") });
    expect(fields().contentEN.value).toBe(line);
    expect(fields().contentSE.value).toBe("");

    await typeInto(fields().labelEN, "Anything else");
    await click(button("Save"));

    expect(alertSpy).not.toHaveBeenCalled();
    expect(addDocument).toHaveBeenCalledTimes(1);
    const [collection, payload] = addDocument.mock.calls[0] as [
      string,
      ChatTemplateData,
    ];
    expect(collection).toBe("chatTemplates");
    expect(payload.labelEN).toBe("Anything else");
    expect(payload.contentEN).toBe(line);
    expect(payload.labelSE).toBe("");
    expect(payload.contentSE).toBe("");
  });

  it("still saves a Swedish-only template", async () => {
    await mount({ template: promotionPrefill("Tack för att du väntade!", "se", "u1") });
    await typeInto(fields().labelSE, "Väntan");
    await click(button("Save"));

    expect(alertSpy).not.toHaveBeenCalled();
    expect(addDocument).toHaveBeenCalledTimes(1);
  });

  it("refuses a form with neither language filled in", async () => {
    await mount({ template: null });
    await click(button("Save"));

    expect(alertSpy).toHaveBeenCalledWith(
      "Fill in the label and content for at least one language."
    );
    expect(addDocument).not.toHaveBeenCalled();
  });

  it("refuses a language that has a label but no content, even beside a complete one", async () => {
    await mount({ template: promotionPrefill("Your ticket is refunded.", "en", "u1") });
    await typeInto(fields().labelEN, "Refunded");
    await typeInto(fields().labelSE, "Återbetald");
    await click(button("Save"));

    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(String(alertSpy.mock.calls[0][0])).toMatch(/Swedish/);
    expect(addDocument).not.toHaveBeenCalled();
  });

  it("refuses a language that has content but no label", async () => {
    await mount({ template: promotionPrefill("Tack!", "se", "u1") });
    await typeInto(fields().labelEN, "Thanks");
    await typeInto(fields().contentEN, "   ");
    await click(button("Save"));

    // Whitespace is not content: the English side is a label with nothing to
    // insert, and the Swedish side has content with no label.
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(addDocument).not.toHaveBeenCalled();
  });

  it("refuses English triggers on a template with no English content", async () => {
    // What the matcher would do with them: index nothing, silently.
    await mount({ template: promotionPrefill("Kan du skicka ditt bokningsnummer?", "se", "u1") });
    await typeInto(fields().labelSE, "Bokning");
    await typeInto(fields().triggersEN, "bn");
    await click(button("Save"));

    expect(alertSpy).toHaveBeenCalledWith("English triggers need English content.");
    expect(addDocument).not.toHaveBeenCalled();
  });

  it("refuses Swedish triggers on a template with no Swedish content", async () => {
    await mount({ template: promotionPrefill("Could you send the booking number?", "en", "u1") });
    await typeInto(fields().labelEN, "Booking");
    await typeInto(fields().triggersSE, "bok");
    await click(button("Save"));

    expect(alertSpy).toHaveBeenCalledWith("Swedish triggers need Swedish content.");
    expect(addDocument).not.toHaveBeenCalled();
  });

  it("saves triggers that sit beside their own language's content", async () => {
    await mount({ template: promotionPrefill("Could you send the booking number?", "en", "u1") });
    await typeInto(fields().labelEN, "Booking");
    await typeInto(fields().triggersEN, "bn, Booking no");
    await click(button("Save"));

    expect(alertSpy).not.toHaveBeenCalled();
    const payload = addDocument.mock.calls[0][1] as ChatTemplateData;
    expect(payload.triggersEN).toEqual(["bn", "booking no"]);
    expect(payload.triggersSE).toEqual([]);
  });
});

describe("ChatTemplateModal: leaving without saving", () => {
  it("does not close a typed-in form on a backdrop click the agent then declines", async () => {
    const onClose = vi.fn();
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    await mount({ template: promotionPrefill("Your ticket is refunded.", "en", "u1"), onClose });
    await typeInto(fields().labelEN, "Refund done");

    await clickBackdrop();

    expect(confirmSpy).toHaveBeenCalledWith("Discard unsaved changes?");
    expect(onClose).not.toHaveBeenCalled();
    expect(fields().labelEN.value).toBe("Refund done");
  });

  it("closes a typed-in form on a backdrop click once the agent confirms", async () => {
    const onClose = vi.fn();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await mount({ template: promotionPrefill("Your ticket is refunded.", "en", "u1"), onClose });
    await typeInto(fields().labelEN, "Refund done");

    await clickBackdrop();

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes an untouched form on a backdrop click without asking", async () => {
    const onClose = vi.fn();
    const confirmSpy = vi.spyOn(window, "confirm");
    await mount({ template: promotionPrefill("Your ticket is refunded.", "en", "u1"), onClose });

    await clickBackdrop();

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ignores a text-selection drag that starts in a field and ends on the backdrop", async () => {
    const onClose = vi.fn();
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    await mount({ template: promotionPrefill("Your ticket is refunded.", "en", "u1"), onClose });
    await typeInto(fields().contentEN, "Your ticket has been refunded.");

    // mousedown in the textarea, released past the box: the browser fires the
    // click on the common ancestor, which is the overlay.
    await act(async () => {
      fields().contentEN.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      overlay().dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      overlay().dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(fields().contentEN.value).toBe("Your ticket has been refunded.");
  });

  it("asks before Cancel throws away typed text", async () => {
    const onClose = vi.fn();
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    await mount({ template: null, onClose });
    await typeInto(fields().triggersSE, "hej");

    await click(button("Cancel"));

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("lets Cancel close an untouched form without asking", async () => {
    const onClose = vi.fn();
    const confirmSpy = vi.spyOn(window, "confirm");
    await mount({ template: null, onClose });

    await click(button("Cancel"));

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("ChatTemplateModal: saving", () => {
  it("creates one doc when Save is clicked twice while the first save is in flight", async () => {
    let resolveAdd: (id: string) => void = () => {};
    addDocument.mockImplementation(
      () => new Promise<string>((resolve) => (resolveAdd = resolve))
    );
    const onClose = vi.fn();
    await mount({ template: promotionPrefill("Tack för att du kontaktade SJ.", "se", "u1"), onClose });
    await typeInto(fields().labelSE, "Tack");

    const save = button("Save");
    await click(save);
    await click(save);

    expect(addDocument).toHaveBeenCalledTimes(1);
    expect(save.disabled).toBe(true);

    await act(async () => resolveAdd("doc1"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("creates one doc when two clicks land before React re-renders", async () => {
    // Both clicks in one act: the button is still enabled in the DOM for the
    // second one, so only the ref latch stands between it and a second doc.
    let resolveAdd: (id: string) => void = () => {};
    addDocument.mockImplementation(
      () => new Promise<string>((resolve) => (resolveAdd = resolve))
    );
    await mount({ template: promotionPrefill("Tack för att du kontaktade SJ.", "se", "u1") });
    await typeInto(fields().labelSE, "Tack");

    const save = button("Save");
    await act(async () => {
      save.click();
      save.click();
    });

    expect(addDocument).toHaveBeenCalledTimes(1);
    await act(async () => resolveAdd("doc1"));
  });

  it("still closes, as saved, when the onSaved hook throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const onClose = vi.fn();
    const onSaved = vi.fn(() => {
      throw new Error("hook broke");
    });
    await mount({ template: promotionPrefill("Tack!", "se", "u1"), onSaved, onClose });
    await typeInto(fields().labelSE, "Tack");

    await click(button("Save"));

    expect(alertSpy).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("lets the agent try again after a save fails", async () => {
    addDocument.mockRejectedValueOnce(new Error("offline"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const onSaved = vi.fn();
    await mount({ template: promotionPrefill("Tack!", "se", "u1"), onSaved });
    await typeInto(fields().labelSE, "Tack");

    await click(button("Save"));
    expect(alertSpy).toHaveBeenCalledWith("Failed to save template.");
    expect(onSaved).not.toHaveBeenCalled();

    await click(button("Save"));
    expect(addDocument).toHaveBeenCalledTimes(2);
    expect(onSaved).toHaveBeenCalledWith("new-id");
  });

  it("reports a landed create through onSaved, before closing", async () => {
    const order: string[] = [];
    const onSaved = vi.fn(() => order.push("saved"));
    const onClose = vi.fn(() => order.push("closed"));
    await mount({ template: promotionPrefill("Tack!", "se", "u1"), onSaved, onClose });
    await typeInto(fields().labelSE, "Tack");

    await click(button("Save"));

    expect(onSaved).toHaveBeenCalledWith("new-id");
    expect(order).toEqual(["saved", "closed"]);
  });

  it("never writes the doc id into the doc it updates", async () => {
    // Exactly what the panel hands the modal: { id: doc.id, ...doc.data() }.
    const fromSnapshot: ChatTemplateData = {
      ...blank(),
      id: "doc-123",
      labelSE: "Hej",
      contentSE: "Hej och välkommen",
      labelEN: "Hi",
      contentEN: "Hi and welcome",
    };
    const onSaved = vi.fn();
    await mount({ template: fromSnapshot, onSaved });

    await click(button("Save"));

    expect(updateDocument).toHaveBeenCalledTimes(1);
    const [collection, docId, payload] = updateDocument.mock.calls[0] as [
      string,
      string,
      Record<string, unknown>,
    ];
    expect(collection).toBe("chatTemplates");
    expect(docId).toBe("doc-123");
    expect(Object.prototype.hasOwnProperty.call(payload, "id")).toBe(false);
    expect(onSaved).toHaveBeenCalledWith("doc-123");
  });
});

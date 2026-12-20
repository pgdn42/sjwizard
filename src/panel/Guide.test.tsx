// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { FormData } from "../types";
import { Editor } from "./Editor";
import { Spotlight } from "./Guide";
import type { EditorProps } from "./ports";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const forms: FormData = {
  ersattning: {
    caseNumber: "",
    decision: "50%",
    trainNumber: "421",
    departureDate: "",
    departureStation: "",
    arrivalStation: "",
    delay: "",
    producer: "",
    subCases: [],
  },
  merkostnader: { caseNumber: "", category: "", decision: "", compensation: "", subCases: [] },
  ticket: { bookingNumber: "", cardNumber: "", cost: "" },
  templates: { selectedTemplate: "", templateContent: "" },
  notes: { bookingNumber: "", newBookingNumber: "", extraNote: "", notesContent: "" },
};

let stop: (() => Promise<void>) | null = null;

/** The editor below some forms, as in the panel. */
async function start(contentSE: string, withForms = true) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  stop = async () => {
    await act(async () => root.unmount());
    host.remove();
  };
  let pick: (name: string) => void = () => {};
  const props: EditorProps = {
    target: {
      type: "template",
      kind: "chat",
      template: { id: "t", ownerId: "u", visibility: "private", labelSE: "", contentSE, labelEN: "", contentEN: "" },
    },
    ctx: { forms, userName: "Elin" },
    platform: { kind: "extension", openLink: () => {} },
    onFieldPicked: (handler) => {
      pick = handler;
      return () => {};
    },
    guide: true,
    onGuideDone: vi.fn(),
    onSaveButton: async () => {},
    onSaveTemplate: async () => {},
    onClose: vi.fn(),
  };
  await act(async () =>
    root.render(
      <div data-theme="sj">
        {withForms && <div data-guide="forms" />}
        <Editor {...props} />
      </div>
    )
  );
  return { host, props, pick: (name: string) => act(async () => pick(name)) };
}

afterEach(async () => {
  await stop?.();
  stop = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const guide = () => document.querySelector<HTMLElement>(".e-guide");
const says = () => guide()?.querySelector("p")?.textContent ?? null;
const press = (text: string) =>
  act(async () => [...guide()!.querySelectorAll("button")].find((b) => b.textContent === text)!.click());

const NAME = "@Namn blir ditt namn när du använder mallen.";
const FORMS = "Klicka på ett fält så läggs det in i texten.";
const RESULT = "Här ser du hur texten blir.";

describe("the guide", () => {
  it("goes from the name to the result to the forms, and leaves the focus alone at the end", async () => {
    const { props, host } = await start("Hej, @Namn här.");
    expect(says()).toBe(NAME);
    expect(guide()!.textContent).toContain("2 av 5");
    expect(guide()!.dataset.theme).toBe("sj");
    expect(document.activeElement?.textContent).toBe("Nästa");
    await press("Nästa");
    expect(says()).toBe(RESULT);
    expect(document.activeElement?.textContent).toBe("Nästa");
    await press("Nästa");
    expect(says()).toBe(FORMS);
    expect(guide()!.textContent).toContain("4 av 5");
    expect(props.onGuideDone).not.toHaveBeenCalled();
    const focus = vi.spyOn(host.querySelector("textarea")!, "focus");
    await press("Nästa");
    expect(guide()).toBeNull();
    expect(vi.mocked(props.onGuideDone).mock.calls).toEqual([[true]]);
    expect(focus).not.toHaveBeenCalled();
  });

  it("shows a clicked field arrive in the text before it goes on", async () => {
    const { host, props, pick } = await start("Hej, @Namn här. Tåg");
    await press("Nästa");
    await press("Nästa");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await pick("Tågnummer");
    expect(host.querySelector("textarea")!.value).toBe("Hej, @Namn här. Tåg @Tågnummer");
    expect(host.querySelector(".is-new")?.textContent).toBe("@Tågnummer");
    expect(guide()).toBeNull();
    await act(async () => vi.advanceTimersByTime(800));
    expect(props.onGuideDone).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(200));
    expect(vi.mocked(props.onGuideDone).mock.calls).toEqual([[true]]);
    expect(host.querySelector(".is-new")).toBeNull();
  });

  it("skips what is not there, and can be skipped", async () => {
    const { host, props } = await start("Hej!");
    expect(says()).toBe(RESULT);
    await press("Hoppa över");
    expect(guide()).toBeNull();
    expect(vi.mocked(props.onGuideDone).mock.calls).toEqual([[false]]);
    expect(document.activeElement).toBe(host.querySelector("textarea"));
  });

  it("ends when nothing is left to point at", async () => {
    const { props } = await start("", false);
    await press("Nästa");
    expect(guide()).toBeNull();
    expect(vi.mocked(props.onGuideDone).mock.calls).toEqual([[true]]);
  });

  it("says Klar on the last step, with nothing left to skip", async () => {
    const { host } = await start("Hej!");
    await press("Hoppa över");
    const root = createRoot(host.appendChild(document.createElement("div")));
    const onNext = vi.fn();
    await act(async () =>
      root.render(
        <div data-guide="edit-buttons">
          <Spotlight step={4} onNext={onNext} onSkip={() => {}} />
        </div>
      )
    );
    expect(guide()!.textContent).toContain("5 av 5");
    expect([...guide()!.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Klar"]);
    await press("Klar");
    expect(onNext).toHaveBeenCalledOnce();
    await act(async () => root.unmount());
  });

  it("ends on Escape and leaves the editor open", async () => {
    const { props } = await start("Hej, @Namn här.");
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
      );
    });
    expect(guide()).toBeNull();
    expect(vi.mocked(props.onGuideDone).mock.calls).toEqual([[false]]);
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("follows its target, and stays inside a slim window", async () => {
    const { host } = await start("Hej, @Namn här.");
    const bubble = guide()!.querySelector<HTMLElement>(".e-bubble")!;
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(420);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(920);
    vi.spyOn(bubble, "offsetWidth", "get").mockReturnValue(236);
    vi.spyOn(bubble, "offsetHeight", "get").mockReturnValue(80);
    const move = async (left: number, top: number) => {
      vi.spyOn(host.querySelector('[data-guide="name"]')!, "getBoundingClientRect").mockReturnValue(
        new DOMRect(left, top, 40, 20)
      );
      await act(async () => {
        await new Promise((done) => setTimeout(done, 40));
      });
      return [bubble.style.left, bubble.style.top];
    };
    expect(await move(370, 600)).toEqual(["176px", "633px"]);
    expect(await move(10, 300)).toEqual(["8px", "333px"]);
    // No room below.
    expect(await move(200, 860)).toEqual(["102px", "767px"]);
  });
});

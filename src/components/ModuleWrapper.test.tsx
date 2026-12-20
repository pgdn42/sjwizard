// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ModuleLayout, ModuleSpan } from "../types";

// The drag listeners are spies, so a test can see whether a pointerdown on a
// control would have started a drag.
const dnd = vi.hoisted(() => ({
  onPointerDown: vi.fn(),
  onKeyDown: vi.fn(),
}));
vi.mock("@dnd-kit/sortable", () => ({
  useSortable: () => ({
    attributes: {},
    listeners: { onPointerDown: dnd.onPointerDown, onKeyDown: dnd.onKeyDown },
    setNodeRef: () => {},
    transform: null,
    transition: undefined,
    isDragging: false,
  }),
}));

import { ModuleWrapper, SPAN_BASIS } from "./ModuleWrapper";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// --- a ResizeObserver jsdom does not have -------------------------------------

let observed: { callback: ResizeObserverCallback; target: Element | null }[] = [];

class FakeResizeObserver {
  private entry: { callback: ResizeObserverCallback; target: Element | null };
  constructor(callback: ResizeObserverCallback) {
    this.entry = { callback, target: null };
    observed.push(this.entry);
  }
  observe(target: Element) {
    this.entry.target = target;
  }
  unobserve() {}
  disconnect() {
    observed = observed.filter((e) => e !== this.entry);
  }
}

/** Drags the observed module to a size, inline height included, and tells its observer. */
function resizeTo(width: number, height: number) {
  for (const { target } of observed) {
    if (target) (target as HTMLElement).style.height = `${height}px`;
  }
  layOutAt(width, height);
}

/** Gives the observed module a size nobody dragged it to, as its content does. */
function layOutAt(width: number, height: number) {
  for (const { callback, target } of observed) {
    if (!target) continue;
    Object.defineProperty(target, "offsetWidth", { value: width, configurable: true });
    Object.defineProperty(target, "offsetHeight", { value: height, configurable: true });
    act(() => {
      callback([{ target } as ResizeObserverEntry], {} as ResizeObserver);
      vi.advanceTimersByTime(500);
    });
  }
}

// --- rendering helpers -------------------------------------------------------

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  observed = [];
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  dnd.onPointerDown.mockClear();
  dnd.onKeyDown.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

type Props = Partial<React.ComponentProps<typeof ModuleWrapper>>;

function render(props: Props = {}) {
  act(() => {
    root.render(
      <ModuleWrapper id="chat" title="Chat Templates" onToggleCollapse={() => {}} {...props}>
        <div>content</div>
      </ModuleWrapper>
    );
  });
}

const squash = (css: string) => css.replace(/\s+/g, "");
const wrapper = () => host.querySelector<HTMLElement>(".module-wrapper-container")!;
const widthButton = () => host.querySelector<HTMLButtonElement>('button[title="Width"]')!;
const menu = () => document.body.querySelector<HTMLElement>('[role="menu"]');
const item = (label: string) =>
  [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')].find(
    (b) => b.textContent?.includes(label)
  )!;

function click(el: Element) {
  act(() => {
    (el as HTMLElement).click();
  });
}

function pointerDown(el: Element) {
  act(() => {
    el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
  });
}

// --- span → width ------------------------------------------------------------

describe("span", () => {
  it.each<[ModuleSpan, string]>([
    ["full", "100%"],
    ["1/2", "calc((100% - 5px) / 2)"],
    ["1/3", "calc((100% - 10px) / 3)"],
    ["2/3", "calc((200% - 5px) / 3)"],
  ])("%s sets the flex basis and width", (span, basis) => {
    expect(SPAN_BASIS[span]).toBe(basis);
    render({ span });
    const el = wrapper();
    expect(el.style.flexGrow).toBe("0");
    expect(el.style.flexShrink).toBe("0");
    // jsdom rewrites calc(), and spaces it differently in the flex shorthand;
    // compare against how it parses the same value
    const probe = document.createElement("div");
    probe.style.width = basis;
    expect(probe.style.width).not.toBe("");
    expect(el.style.width).toBe(probe.style.width);
    expect(squash(el.style.flexBasis)).toBe(squash(probe.style.width));
    expect(el.style.minWidth).toBe("0px");
    expect(el.style.maxWidth).toBe("100%");
    expect(el.style.boxSizing).toBe("border-box");
  });

  it("is full width when no span is saved", () => {
    render();
    expect(wrapper().style.width).toBe("100%");
    expect(wrapper().style.flexBasis).toBe("100%");
  });

  it("only lets the height be dragged", () => {
    render({ span: "1/2", height: "300px" });
    expect(wrapper().style.resize).toBe("vertical");
    expect(wrapper().style.height).toBe("300px");
  });

  it("keeps the span's width while collapsed", () => {
    render({ span: "1/2", isCollapsed: true });
    const el = wrapper();
    const probe = document.createElement("div");
    probe.style.width = SPAN_BASIS["1/2"];
    expect(el.style.width).toBe(probe.style.width);
    expect(squash(el.style.flexBasis)).toBe(squash(probe.style.width));
    expect(el.style.minWidth).toBe("0px");
  });
});

// --- the width menu ----------------------------------------------------------

describe("width menu", () => {
  it("opens with the current span marked and reports a new choice", () => {
    const onSpanChange = vi.fn();
    render({ span: "1/2", onSpanChange });
    expect(menu()).toBeNull();

    click(widthButton());
    expect(menu()).not.toBeNull();
    expect(widthButton().getAttribute("aria-expanded")).toBe("true");
    expect(item("½").getAttribute("aria-checked")).toBe("true");
    expect(item("Full").getAttribute("aria-checked")).toBe("false");

    click(item("⅓"));
    expect(onSpanChange).toHaveBeenCalledWith("chat", "1/3");
    expect(menu()).toBeNull();
  });

  it("closes without a change when the current span is picked", () => {
    const onSpanChange = vi.fn();
    render({ span: "full", onSpanChange });
    click(widthButton());
    click(item("Full"));
    expect(onSpanChange).not.toHaveBeenCalled();
    expect(menu()).toBeNull();
  });

  it("closes on Escape", () => {
    render({ onSpanChange: vi.fn() });
    click(widthButton());
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(menu()).toBeNull();
  });

  it("closes on a click outside, but not on one inside", () => {
    render({ onSpanChange: vi.fn() });
    click(widthButton());
    pointerDown(item("⅔"));
    expect(menu()).not.toBeNull();

    pointerDown(document.body);
    expect(menu()).toBeNull();
  });

  it("closes when the button is clicked again", () => {
    render({ onSpanChange: vi.fn() });
    click(widthButton());
    click(widthButton());
    expect(menu()).toBeNull();
  });

  it("is not offered without onSpanChange", () => {
    render();
    expect(widthButton()).toBeNull();
  });

  it("is offered on a collapsed module too", () => {
    const onSpanChange = vi.fn();
    render({ isCollapsed: true, span: "1/3", onSpanChange });
    click(widthButton());
    expect(item("⅓").getAttribute("aria-checked")).toBe("true");
    click(item("Full"));
    expect(onSpanChange).toHaveBeenCalledWith("chat", "full");
  });

  it("never starts a drag, even inside the collapsed bar's drag handle", () => {
    render({ isCollapsed: true, onSpanChange: vi.fn() });
    // The bar itself does start one: the spies are wired.
    pointerDown(host.querySelector(".module-wrapper-container > div")!);
    expect(dnd.onPointerDown).toHaveBeenCalledTimes(1);
    dnd.onPointerDown.mockClear();

    pointerDown(widthButton());
    act(() => {
      widthButton().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true }));
    });
    click(widthButton());
    pointerDown(item("½"));
    click(item("½"));
    expect(dnd.onPointerDown).not.toHaveBeenCalled();
    expect(dnd.onKeyDown).not.toHaveBeenCalled();
  });
});

// --- resize reporting --------------------------------------------------------

describe("resize", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("reports a height change", () => {
    const onResizeEnd = vi.fn();
    render({ span: "1/2", height: "300px", onResizeEnd });
    resizeTo(200, 420);
    expect(onResizeEnd).toHaveBeenCalledTimes(1);
    expect(onResizeEnd.mock.calls[0][0]).toBe("chat");
    expect(onResizeEnd.mock.calls[0][2]).toBe("420px");
  });

  it("stays quiet when only the width changed", () => {
    const onResizeEnd = vi.fn();
    render({ span: "1/2", height: "300px", onResizeEnd });
    resizeTo(180, 300);
    resizeTo(260, 300);
    expect(onResizeEnd).not.toHaveBeenCalled();
  });

  it("treats a numeric saved height as px", () => {
    const onResizeEnd = vi.fn();
    render({ height: 300, onResizeEnd });
    resizeTo(500, 300);
    expect(onResizeEnd).not.toHaveBeenCalled();
  });

  it("leaves a height the content set alone", () => {
    const onResizeEnd = vi.fn();
    render({ onResizeEnd });
    layOutAt(400, 120);
    layOutAt(400, 260);
    expect(onResizeEnd).not.toHaveBeenCalled();
  });

  it("ignores a module that is not laid out yet", () => {
    const onResizeEnd = vi.fn();
    render({ onResizeEnd });
    resizeTo(0, 0);
    expect(onResizeEnd).not.toHaveBeenCalled();
  });

  it("does not observe a collapsed module", () => {
    render({ isCollapsed: true, onResizeEnd: vi.fn() });
    expect(observed).toHaveLength(0);
  });
});

// --- the panel's handler -----------------------------------------------------

/** The same update App.handleSpanChange makes, over a local layout. */
function Panel({ onLayout }: { onLayout: (layout: ModuleLayout[]) => void }) {
  const [layout, setLayout] = useState<ModuleLayout[]>([
    { id: "chat", isCollapsed: false },
    { id: "assistant", isCollapsed: false, span: "1/2" },
  ]);
  const handleSpanChange = (id: string, span: ModuleSpan) => {
    const next = layout.map((item) => (item.id === id ? { ...item, span } : item));
    setLayout(next);
    onLayout(next);
  };
  return (
    <>
      {layout.map((item) => (
        <ModuleWrapper
          key={item.id}
          id={item.id}
          isCollapsed={item.isCollapsed}
          onToggleCollapse={() => {}}
          span={item.span}
          onSpanChange={handleSpanChange}
        >
          <div>{item.id}</div>
        </ModuleWrapper>
      ))}
    </>
  );
}

describe("onSpanChange in a panel", () => {
  it("updates only that module's span, and its width follows", () => {
    const onLayout = vi.fn();
    act(() => {
      root.render(<Panel onLayout={onLayout} />);
    });
    const [chat, assistant] = host.querySelectorAll<HTMLElement>(".module-wrapper-container");
    expect(chat.style.width).toBe("100%");

    click(chat.querySelector('button[title="Width"]')!);
    click(item("½"));

    expect(onLayout).toHaveBeenCalledWith([
      { id: "chat", isCollapsed: false, span: "1/2" },
      { id: "assistant", isCollapsed: false, span: "1/2" },
    ]);
    const probe = document.createElement("div");
    probe.style.width = SPAN_BASIS["1/2"];
    expect(chat.style.width).toBe(probe.style.width);
    expect(assistant.style.width).toBe(probe.style.width);
  });
});

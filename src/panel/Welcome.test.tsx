// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Backend, Platform } from "./ports";
import { Settings } from "./Settings";
import { standardSettings } from "./standard";
import { DEMO_NAMES } from "./typedNames";
import { Welcome } from "./Welcome";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const web: Platform = { kind: "web", openLink: () => {}, openSlimWindow: () => {} };
const extension: Platform = { kind: "extension", openLink: () => {} };

let root: Root;
let host: HTMLElement;
const onDone = vi.fn();
const onTheme = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  onDone.mockClear();
  onTheme.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const render = (platform: Platform, theme = "original") =>
  act(() => root.render(<Welcome platform={platform} theme={theme} onTheme={onTheme} onDone={onDone} />));
const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
/** Focusing queues a task of jsdom's own. Let it run, and only what is still to come counts. */
const timersLeft = () => {
  pass(0);
  return vi.getTimerCount();
};
const find = <T extends Element>(selector: string) => host.querySelector<T>(selector)!;
const nameField = () => find<HTMLInputElement>(".w-field input");
const greeting = () => find(".w-greeting p").textContent;
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(text));

function write(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const select = el instanceof HTMLSelectElement;
  const proto = select ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event(select ? "change" : "input", { bubbles: true }));
  });
}

describe("the name that writes itself", () => {
  it("grows letter by letter in the field and in every template, then makes way for the next", () => {
    render(web);
    const seen = new Set<string>();
    for (let i = 0; i < 160; i += 1) {
      pass(50);
      const name = nameField().placeholder;
      seen.add(name);
      expect(greeting()).toBe(`Hejsan du chattar med ${name}.Hur kan jag hjälpa dig?`);
      expect(find(".w-pair").textContent).toContain(`you're chatting with ${name}.`);
      expect(find(".w-pair").textContent).toContain(`du chattar med ${name}.Ett ögonblick`);
    }
    for (const step of ["E", "El", "Eli", "Elin", "", "O", "Om", "Oma", "Omar"]) expect(seen).toContain(step);
    expect(nameField().value).toBe("");
  });

  it("gets to every name and starts over", () => {
    render(web);
    const names: string[] = [];
    for (let i = 0; i < 1000; i += 1) {
      pass(50);
      const name = nameField().placeholder;
      if (DEMO_NAMES.includes(name) && names[names.length - 1] !== name) names.push(name);
    }
    expect(names.slice(0, DEMO_NAMES.length + 1)).toEqual([...DEMO_NAMES, DEMO_NAMES[0]]);
  });

  it("stops when the field is focused, leaving no timer and no half name", () => {
    render(web);
    pass(800);
    expect(nameField().placeholder).not.toBe("");
    act(() => nameField().focus());
    expect(timersLeft()).toBe(0);
    expect(nameField().placeholder).toBe("");
    expect(greeting()).toBe("Hejsan du chattar med Namn.Hur kan jag hjälpa dig?");
  });

  it("starts again when the field is left empty, also after something was typed and taken away", () => {
    render(web);
    for (const typed of [null, "Maja", "  "]) {
      act(() => nameField().focus());
      if (typed !== null) write(nameField(), typed);
      if (typed === "Maja") write(nameField(), "");
      pass(2000);
      expect(nameField().placeholder).toBe("");
      act(() => nameField().blur());
      pass(1000);
      expect(nameField().value).toBe("");
      expect(DEMO_NAMES[0].startsWith(nameField().placeholder)).toBe(true);
      expect(nameField().placeholder).not.toBe("");
      expect(greeting()).toContain(nameField().placeholder);
    }
  });

  it("stays away once there is a name, also after the field is left", () => {
    render(web);
    act(() => nameField().focus());
    write(nameField(), "Maja");
    act(() => nameField().blur());
    expect(timersLeft()).toBe(0);
    expect(greeting()).toContain("du chattar med Maja.");
  });

  it("gives way to a typed name, even without focus first", () => {
    render(web);
    pass(800);
    write(nameField(), "Maja");
    expect(timersLeft()).toBe(0);
    pass(10_000);
    expect(greeting()).toBe("Hejsan du chattar med Maja.Hur kan jag hjälpa dig?");
  });

  it("leaves no timer behind when the page closes", () => {
    render(web);
    pass(800);
    expect(timersLeft()).toBe(1);
    act(() => root.unmount());
    expect(timersLeft()).toBe(0);
    root = createRoot(host);
  });

  it("is kept from screen readers until there is a real name", () => {
    render(web);
    expect(find(".w-templates").getAttribute("aria-hidden")).toBe("true");
    expect(find(".w-templates").querySelector("[aria-live], [role=status]")).toBeNull();
    write(nameField(), "Maja");
    expect(find(".w-templates").getAttribute("aria-hidden")).toBe("false");
  });

  it("only changes whole names, slowly, for someone who wants less motion", () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    render(web);
    const seen: string[] = [];
    for (let i = 0; i < 100; i += 1) {
      const name = nameField().placeholder;
      if (seen[seen.length - 1] !== name) seen.push(name);
      pass(100);
    }
    expect(seen).toEqual(DEMO_NAMES.slice(0, seen.length));
    expect(seen.length).toBe(2);
    act(() => nameField().focus());
    expect(timersLeft()).toBe(0);
  });
});

describe("the buttons' demonstration", () => {
  const results = () => [...host.querySelectorAll(".w-results dd")].map((d) => d.querySelector(".t-line")?.textContent);
  const cell = <T extends HTMLInputElement | HTMLSelectElement = HTMLInputElement>(key: string) =>
    find<T>(`[data-cell="${key}"] :is(input, select)`);

  it("writes the log and the link from the fields", () => {
    render(web);
    const day = new Date().toLocaleDateString("sv-SE");
    expect(cell("departureDate").value).toBe(day);
    expect(host.querySelector('[data-cell="delay"]')).toBeNull();
    expect(results()).toEqual([
      `1-10125930276 EVF 50% TÅG 429 ${day}`,
      `https://www.sj.se/trafikinformation/tag/429?date=${day}`,
    ]);
    write(cell("trainNumber"), "538");
    write(cell<HTMLSelectElement>("decision"), "100%");
    expect(results()).toEqual([
      `1-10125930276 EVF 100% TÅG 538 ${day}`,
      `https://www.sj.se/trafikinformation/tag/538?date=${day}`,
    ]);
  });

  it("points at a field that is empty", () => {
    render(web);
    write(cell("trainNumber"), "");
    expect(find('[data-cell="trainNumber"]').hasAttribute("data-gap")).toBe(true);
    expect(find('[data-cell="decision"]').hasAttribute("data-gap")).toBe(false);
    expect(results()[0]).toContain("TÅG Tågnummer");
    expect(button("Tåginfo")!.disabled).toBe(true);
    expect(host.querySelector(".w-link")).toBeNull();
  });

  it("copies the log for real, and says so for a moment", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    render(web);
    act(() => nameField().focus());
    const note = () => find(".w-results [role=status]").textContent;
    expect(note()).toBe("Klicka för att kopiera");
    await act(async () => button("Logg")!.click());
    expect(writeText.mock.calls).toEqual([[results()[0]]]);
    expect(note()).toBe("Kopierat");
    pass(2000);
    expect(note()).toBe("Klicka för att kopiera");
    writeText.mockRejectedValueOnce(new Error("denied"));
    await act(async () => button("Logg")!.click());
    expect(note()).toBe("Det gick inte att kopiera");
    act(() => root.unmount());
    expect(timersLeft()).toBe(0);
    root = createRoot(host);
  });

  it("opens the train's page from the button and from the link", () => {
    const openLink = vi.fn();
    render({ ...web, openLink });
    act(() => button("Tåginfo")!.click());
    act(() => find<HTMLAnchorElement>(".w-link").click());
    expect(openLink.mock.calls).toEqual([[results()[1]], [results()[1]]]);
  });
});

describe("leaving the first visit", () => {
  it("opens here with the name, once", () => {
    render(web);
    write(nameField(), "  Maja ");
    act(() => button("Kom igång")!.click());
    act(() => button("Kom igång")!.click());
    expect(onDone.mock.calls).toEqual([[{ userName: "Maja", slimWindow: false }]]);
  });

  it("opens in a slim window", () => {
    render(web);
    write(nameField(), "Maja");
    act(() => button("Öppna ett smalt fönster")!.click());
    expect(onDone.mock.calls).toEqual([[{ userName: "Maja", slimWindow: true }]]);
  });

  it("has to be told a name first, not just shown one or given spaces", () => {
    render(web);
    pass(1500);
    const hint = () => host.querySelector("[role=alert]")?.textContent;
    expect(hint()).toBeUndefined();
    for (const way of ["Kom igång", "Öppna ett smalt fönster"]) {
      act(() => button(way)!.click());
      expect(hint()).toBe("Skriv ditt namn först. Det används i mallarna.");
      expect(document.activeElement).toBe(nameField());
      write(nameField(), "M");
      expect(hint()).toBeUndefined();
      write(nameField(), "   ");
    }
    act(() => nameField().form!.requestSubmit());
    expect(onDone).not.toHaveBeenCalled();
  });

  it("goes on with Enter in the name field, and only there", () => {
    render(web);
    write(nameField(), "Maja");
    // A browser turns Enter into submitting the form the field is in.
    expect(find<HTMLInputElement>('[data-cell="trainNumber"] input').form).toBeNull();
    act(() => nameField().form!.requestSubmit());
    expect(onDone.mock.calls).toEqual([[{ userName: "Maja", slimWindow: false }]]);
  });

  it("has neither the slim window nor the browser storage line in the extension", () => {
    render(extension);
    expect(button("smalt fönster")).toBeUndefined();
    expect(host.textContent).not.toContain("webbläsaren");
    render(web);
    expect(host.textContent).toContain("Allt du skapar sparas bara i den här webbläsaren. Rensar du kakorna försvinner det.");
  });

  it("tries a theme on the spot", () => {
    render(web, "sj");
    expect(find("main").getAttribute("data-theme")).toBe("sj");
    expect(find<HTMLInputElement>('input[value="sj"]').checked).toBe(true);
    act(() => find<HTMLInputElement>('input[value="dark"]').click());
    expect(onTheme.mock.calls).toEqual([["dark"]]);
    render(web, "gone");
    expect(find("main").getAttribute("data-theme")).toBe("original");
  });
});

describe("in the extension's side panel", () => {
  const onSignIn = vi.fn();
  const renderSlim = (signIn: typeof onSignIn | undefined = onSignIn) =>
    act(() =>
      root.render(<Welcome platform={extension} theme="sj" onTheme={onTheme} onSignIn={signIn} onDone={onDone} />)
    );
  const hint = () => host.querySelector("[role=alert]")?.textContent;
  beforeEach(() => onSignIn.mockClear());

  it("has everything but the log and the link", () => {
    renderSlim();
    expect(find("main").classList.contains("is-slim")).toBe(true);
    expect(host.querySelector(".w-templates")).not.toBeNull();
    expect(host.querySelector(".w-form")).toBeNull();
    expect(host.querySelectorAll(".t-theme")).toHaveLength(5);
    expect([...host.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Kom igång", "Logga in", "Skapa konto"]);
    render(web);
    expect(find("main").classList.contains("is-slim")).toBe(false);
    expect(host.querySelector(".w-form")).not.toBeNull();
  });

  it("starts without an account", () => {
    renderSlim();
    write(nameField(), "Maja");
    expect(greeting()).toContain("du chattar med Maja.");
    act(() => button("Kom igång")!.click());
    expect(onDone.mock.calls).toEqual([[{ userName: "Maja", slimWindow: false }]]);
  });

  it("needs a name for a new account, and takes it along", () => {
    renderSlim();
    act(() => button("Skapa konto")!.click());
    expect(onSignIn).not.toHaveBeenCalled();
    expect(hint()).toBe("Skriv ditt namn först. Det används i mallarna.");
    expect(document.activeElement).toBe(nameField());
    write(nameField(), " Maja ");
    act(() => button("Skapa konto")!.click());
    expect(onSignIn.mock.calls).toEqual([[{ isNew: true, userName: "Maja" }]]);
  });

  it("does not ask somebody who has an account for a name", () => {
    renderSlim();
    act(() => button("Logga in")!.click());
    expect(onSignIn.mock.calls).toEqual([[{ isNew: false, userName: "" }]]);
    expect(hint()).toBeUndefined();
  });

  it("says nothing of accounts to somebody signed in", () => {
    act(() => root.render(<Welcome platform={extension} theme="sj" onTheme={onTheme} onDone={onDone} />));
    expect([...host.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Kom igång"]);
    expect(host.textContent).not.toContain("konto");
  });
});

describe("turning into the panel", () => {
  const rules = [...readFileSync("src/panel/setupParts.css", "utf8").matchAll(
    /^(html\[data-morphing\] .+) \{\s+view-transition-name: (sjw-[a-z]+);/gm
  )].map(([, selector, name]) => ({ selector, name }));
  const named = () =>
    rules.flatMap(({ selector, name }) => [...document.querySelectorAll(selector)].map(() => name)).sort();

  afterEach(() => delete document.documentElement.dataset.morphing);

  it("names its parts, each once, and only during the move", () => {
    render(web);
    expect(named()).toEqual([]);
    document.documentElement.dataset.morphing = "";
    expect(named()).toEqual(["sjw-form", "sjw-main", "sjw-name", "sjw-side", "sjw-slim", "sjw-templates", "sjw-theme"]);
  });

  it("finds the same ones in the settings, the frame around them counted once", () => {
    document.documentElement.dataset.morphing = "";
    act(() =>
      root.render(
        <Settings
          embedded
          layouts={[{ id: "1", name: "Standard" }]}
          onRenameLayout={() => {}}
          settings={standardSettings("web")}
          session={{ uid: "me", email: null }}
          platform={web}
          backend={{} as Backend}
          templates={{ chat: [], templates: [] }}
          onChange={() => {}}
          onReplayGuide={() => {}}
          onSignIn={() => {}}
          onClose={() => {}}
        />
      )
    );
    expect(named()).toEqual(["sjw-name", "sjw-side", "sjw-slim", "sjw-theme"]);
    host.className = "p-side";
    expect(named()).toEqual(["sjw-name", "sjw-slim", "sjw-theme"]);
  });
});

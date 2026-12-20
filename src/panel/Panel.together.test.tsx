// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Panel } from "./Panel";
import { GUIDE_STEPS } from "./ports";
import { createBrowserBackend } from "./web/browserBackend";
import { webPlatform } from "./web/webPlatform";

// One walk through the web page with every real part in place: what each of them
// does is tested next to it, and this is only about them fitting together.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
let clipboard: string[];

const named = <T extends HTMLElement = HTMLElement>(name: string, within: ParentNode = document) => {
  const found = [...within.querySelectorAll<HTMLElement>("button, input, textarea")].find(
    (el) => (el.getAttribute("aria-label") ?? el.textContent) === name
  );
  if (!found) throw new Error(`Nothing called "${name}"`);
  return found as T;
};
const click = (el: HTMLElement) => act(async () => el.click());
const type = (el: HTMLElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el) as object, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
const module = (title: string) => host.querySelector<HTMLElement>(`section[aria-label="${title}"]`)!;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  clipboard = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => void clipboard.push(text) },
  });
  localStorage.setItem(
    "sjwizard:settings",
    JSON.stringify({
      copyConfig: {},
      savedLayouts: { "1": ["ersattning", "ticket", "chat"].map((id) => ({ id })) },
      activeLayoutId: "1",
      userName: "Elin",
      welcomed: true,
      guideSeen: true,
    })
  );
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

it("makes a button out of clicked cells, uses it, and has it there the next time", async () => {
  const open = () => act(async () => root.render(<Panel backend={createBrowserBackend("web")} platform={webPlatform} />));
  await open();

  await click(named("Ersättning vid försening: knappar och layout"));
  await click(named("+ Ny knapp"));
  await type(named("Knappens namn"), "Tåginfo");
  await type(named("Text"), "Tåg");
  await click(named("@Tågnummer"));
  expect(named<HTMLTextAreaElement>("Text").value).toBe("Tåg @Tågnummer");
  await click(named("Spara"));
  expect(module("Chattmallar")).not.toBeNull(); // the editor has left

  await type(named("Tågnummer"), "421");
  await click(named("Tåginfo"));
  expect(clipboard).toEqual(["Tåg 421"]);

  await act(async () => root.unmount());
  root = createRoot(host);
  await open();
  await click(named("Tåginfo"));
  expect(clipboard).toEqual(["Tåg 421", "Tåg 421"]);

  await click(named("Inställningar"));
  expect(host.querySelector('[aria-label="Inställningar"]:not(button)')).not.toBeNull();
});

it("is shown around by the guide, and has changed nothing afterwards", async () => {
  const settings = JSON.parse(localStorage.getItem("sjwizard:settings")!) as object;
  localStorage.setItem("sjwizard:settings", JSON.stringify({ ...settings, guideSeen: false }));
  await act(async () => root.render(<Panel backend={createBrowserBackend("web")} platform={webPlatform} />));
  const before = localStorage.getItem("sjwizard:chat");
  const bubble = () => document.querySelector('[role=dialog][aria-label="Guide"]');

  for (const step of GUIDE_STEPS.keys()) {
    expect(bubble()!.textContent).toContain(`${step + 1} av 5`);
    const { target, text } = GUIDE_STEPS[step];
    expect(bubble()!.textContent).toContain(text);
    expect(document.querySelector(`[data-guide="${target}"]`)).not.toBeNull();
    await click([...bubble()!.querySelectorAll("button")].at(-1)!);
  }
  expect(bubble()).toBeNull();
  expect(module("Chattmallar")).not.toBeNull();
  expect(localStorage.getItem("sjwizard:chat")).toBe(before);
  expect(JSON.parse(localStorage.getItem("sjwizard:settings")!)).toMatchObject({ guideSeen: true });
});

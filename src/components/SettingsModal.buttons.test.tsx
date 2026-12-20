// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { defaultUserSettings } from "../data/defaultUserSettings";
import type { CopyConfig, UserSettings } from "../types";
import { SettingsModal } from "./SettingsModal";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Editing button templates while the settings move underneath: a layout save or
// another panel hands the modal a new userSettings object at any moment.

let host: HTMLDivElement;
let root: Root;
const onSave = vi.fn<(changed: CopyConfig) => void>();

const render = (userSettings: UserSettings) =>
  act(() =>
    root.render(
      <SettingsModal
        isOpen
        onClose={() => {}}
        userSettings={userSettings}
        onSave={onSave}
        currentUser={null}
        onLogout={() => {}}
      />
    )
  );

const buttonNamed = (text: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent === text)!;
const editor = () => host.querySelector<HTMLTextAreaElement>("textarea:not([readonly])")!;

function type(text: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setValue.call(editor(), text);
    editor().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  onSave.mockClear();
  render(defaultUserSettings);
  act(() => buttonNamed("Copy Templates").click());
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("editing buttons", () => {
  it("keeps unsaved text when the settings change elsewhere", () => {
    type("Min nya text");
    render({ ...defaultUserSettings, activeLayoutId: "2" });
    expect(editor().value).toBe("Min nya text");
  });

  it("hands over only the module that was edited", () => {
    type("Min nya text");
    act(() => buttonNamed("Save").click());

    const [changed] = onSave.mock.calls[0];
    expect(Object.keys(changed)).toEqual(["ersattning"]);
    expect(changed.ersattning?.[0].template).toBe("Min nya text");
    expect(changed.ersattning).toHaveLength(defaultUserSettings.copyConfig.ersattning!.length);
  });

  it("has nothing left to save once saved", () => {
    type("Min nya text");
    act(() => buttonNamed("Save").click());
    expect((buttonNamed("Save") as HTMLButtonElement).disabled).toBe(true);
  });
});

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { UserSettings } from "../types";
import { createBackup } from "./backup";
import type { ListModuleId } from "./fields";
import type {
  Backend,
  Layout,
  PanelTemplate,
  Platform,
  SettingsPatch,
  SettingsProps,
  StorageMode,
  StorageState,
  TemplateDraft,
} from "./ports";
import { Settings } from "./Settings";
import { standardSettings } from "./standard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const stored: UserSettings = {
  ...standardSettings("extension"),
  userName: "Elin",
  theme: "original",
};
const tpl = (id: string, text: string): PanelTemplate => ({
  id,
  ownerId: "me",
  visibility: "private",
  labelSE: text,
  contentSE: text,
  labelEN: "",
  contentEN: "",
});
const none: Record<ListModuleId, PanelTemplate[]> = { chat: [], templates: [] };

let root: Root;
let host: HTMLElement;
let patches: SettingsPatch[];
let added: [ListModuleId, TemplateDraft][];
const onClose = vi.fn();
const onRenameLayout = vi.fn();
const onRemoveLayout = vi.fn();
const onReplayGuide = vi.fn();
const onSignIn = vi.fn();
const signOut = vi.fn(async () => {});

const backendWith = (more: Partial<Backend> = {}) =>
  ({
    addTemplate: async (kind: ListModuleId, t: TemplateDraft) => {
      added.push([kind, t]);
      return "new";
    },
    ...more,
  }) as Backend;

/** Stands in for the panel: what is saved comes straight back as settings. */
function Host(props: Partial<SettingsProps> & { backend: Backend }) {
  const [settings, setSettings] = useState(stored);
  const onChange = (patch: SettingsPatch) => {
    patches.push(patch);
    setSettings((s) => ({
      ...s,
      ...patch,
      copyConfig: { ...s.copyConfig, ...patch.copyConfig },
    }));
  };
  const [layouts, setLayouts] = useState<Layout[]>([
    { id: "1", name: "Standard" },
    { id: "b", name: "Chatt" },
  ]);
  return (
    <Settings
      embedded={false}
      layouts={layouts}
      onRenameLayout={(id, name) => {
        onRenameLayout(id, name);
        setLayouts((all) => all.map((l) => (l.id === id ? { id, name } : l)));
      }}
      onRemoveLayout={onRemoveLayout}
      settings={settings}
      session={{ uid: "me", email: "agent@example.com" }}
      platform={{ kind: "extension", openLink: () => {} }}
      templates={none}
      onChange={onChange}
      onReplayGuide={onReplayGuide}
      onSignIn={onSignIn}
      onClose={onClose}
      {...props}
    />
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  patches = [];
  added = [];
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const render = (props: Partial<SettingsProps> = {}) =>
  act(() => root.render(<Host backend={backendWith()} {...props} />));
const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
/** Focusing queues a task of jsdom's own. Let it run, and only what is still to come counts. */
const timersLeft = () => {
  pass(0);
  return vi.getTimerCount();
};
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
const press = (text: string) => act(async () => button(text)!.click());
const section = (name: string) => host.querySelector(`section[aria-label="${name}"]`);
const status = () => [...host.querySelectorAll("[role=status]")].map((s) => s.textContent).join("");
const nameField = () => section("Ditt namn")!.querySelector("input")!;
const layoutField = (n: number) => section("Layouter")!.querySelectorAll("input")[n - 1];

function write(input: HTMLInputElement, value: string) {
  act(() => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("the text fields", () => {
  it("show the name in a template at once but save it after a pause", () => {
    render();
    expect(host.querySelector(".t-sample")?.textContent).toBe("Hejsan du chattar med Elin.Hur kan jag hjälpa dig?");
    write(nameField(), "Ma");
    pass(300);
    write(nameField(), "Maja ");
    expect(host.querySelector(".t-sample")?.textContent).toContain("du chattar med Maja.");
    pass(600);
    expect(patches).toEqual([]);
    pass(200);
    expect(patches).toEqual([{ userName: "Maja" }]);
    act(() => nameField().blur());
    expect(nameField().value).toBe("Maja");
    expect(patches).toHaveLength(1);
    expect(timersLeft()).toBe(0);
  });

  it("save on leaving the field, and nothing when nothing changed", () => {
    render();
    write(nameField(), "Maja");
    act(() => nameField().blur());
    expect(patches).toEqual([{ userName: "Maja" }]);
    write(nameField(), "Majs");
    write(nameField(), "Maja");
    act(() => nameField().blur());
    expect(patches).toHaveLength(1);
  });

  it("save what is still being typed when the page closes", () => {
    render();
    write(nameField(), "Maja");
    act(() => root.unmount());
    expect(patches).toEqual([{ userName: "Maja" }]);
    expect(timersLeft()).toBe(0);
    root = createRoot(host);
  });

  it("save only the layout that was renamed, and give an emptied one its name back", () => {
    render();
    write(layoutField(2), "Mina chattar");
    act(() => layoutField(2).blur());
    expect(onRenameLayout.mock.calls).toEqual([["b", "Mina chattar"]]);
    write(layoutField(1), "");
    act(() => layoutField(1).blur());
    expect(layoutField(1).value).toBe("Standard");
    expect(onRenameLayout).toHaveBeenCalledTimes(1);
    expect(patches).toEqual([]);
  });
});

describe("the layouts", () => {
  it("are as many as there are, and can be removed while more than one is left", () => {
    render();
    expect([1, 2].map((n) => layoutField(n).value)).toEqual(["Standard", "Chatt"]);
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="Ta bort Chatt"]')!.click());
    expect(onRemoveLayout.mock.calls).toEqual([["b"]]);
    render({ layouts: [{ id: "1", name: "Standard" }], onRemoveLayout: undefined });
    expect(section("Layouter")!.querySelectorAll("input")).toHaveLength(1);
    expect(section("Layouter")!.querySelector("button")).toBeNull();
  });
});

describe("the rest of the page", () => {
  it("changes the theme and nothing else", () => {
    render();
    const previews = [...host.querySelectorAll(".t-mini")].map((m) => m.getAttribute("data-theme"));
    expect(previews).toEqual(["original", "dark", "light", "sj", "sj-dark"]);
    act(() => host.querySelector<HTMLInputElement>('input[value="sj-dark"]')!.click());
    expect(patches).toEqual([{ theme: "sj-dark" }]);
    expect(host.querySelector("[role=dialog]")?.getAttribute("data-theme")).toBe("sj-dark");
  });

  it("closes with the button and with Escape, and runs the guide again", async () => {
    render();
    expect(document.activeElement).toBe(button("Tillbaka"));
    await press("Tillbaka");
    act(() => void nameField().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(onClose).toHaveBeenCalledTimes(2);
    await press("Starta guiden");
    expect(onReplayGuide).toHaveBeenCalledTimes(1);
  });

  it("keeps Tab on the page", () => {
    render();
    const tab = (shiftKey: boolean) =>
      act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true })));
    tab(true);
    expect(document.activeElement).toBe(button("Läs in från fil"));
    tab(false);
    expect(document.activeElement).toBe(button("Tillbaka"));
  });

  it("stands beside the panel without taking the focus or closing", () => {
    const field = document.createElement("input");
    document.body.append(field);
    field.focus();
    render({ embedded: true });
    expect(document.activeElement).toBe(field);
    expect(host.querySelector("[role=dialog]")).toBeNull();
    expect(host.querySelector("[role=region]")?.getAttribute("aria-label")).toBe("Inställningar");
    expect(button("Tillbaka")).toBeUndefined();
    expect(host.querySelector("h1")?.textContent).toBe("Inställningar");
    act(() => void nameField().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(onClose).not.toHaveBeenCalled();
    act(() => root.unmount());
    expect(document.activeElement).toBe(field);
    field.remove();
    root = createRoot(host);
  });

  it.each([true, false])("comes in the same order either way (embedded: %s)", async (embedded) => {
    const openSlimWindow = vi.fn();
    const storage = { watch: () => () => {}, choose: async () => {} };
    render({
      embedded,
      platform: { kind: "web", openLink: () => {}, openSlimWindow, extensionUrl: "https://exempel.se/x", version: "1" },
      backend: backendWith({ storage }),
    });
    const parts = [...host.querySelectorAll(".t-contents > :not(.t-group), .t-group > *")].map(
      (el) => el.getAttribute("aria-label") ?? el.querySelector("strong, legend")?.textContent ?? el.className
    );
    expect(parts).toEqual([
      "Ditt namn",
      "Tema",
      "Layouter",
      "Guide",
      "Lagring",
      "Säkerhetskopia",
      "Öppna ett smalt fönster",
      "t-footer",
    ]);
    await press("Öppna ett smalt fönster");
    expect(openSlimWindow).toHaveBeenCalledTimes(1);
  });

  it("shows account, download and version only where there are any", async () => {
    const web: Platform = { kind: "web", openLink: () => {}, extensionUrl: "https://exempel.se/x.zip", version: "1.2.3" };
    render({ platform: web });
    expect(section("Konto")).toBeNull();
    expect(section("Lagring")).toBeNull();
    expect(host.querySelector("a")?.getAttribute("href")).toBe("https://exempel.se/x.zip");
    expect(host.querySelector("a")?.title).toBe("Hämta tillägget på GitHub");
    expect(button("smalt fönster")).toBeUndefined();
    expect(host.textContent).toContain("Version 1.2.3");
    render({ backend: backendWith({ signOut }) });
    expect(section("Konto")?.textContent).toContain("agent@example.com");
    expect(host.querySelector("a")).toBeNull();
    expect(host.textContent).not.toContain("Version");
    await press("Logga ut");
    expect(signOut).toHaveBeenCalledTimes(1);
  });
});

describe("Lagring", () => {
  let tell: (state: StorageState) => void;
  const stop = vi.fn();
  const choose = vi.fn<(mode: StorageMode) => Promise<void>>(async () => {});
  const open = (state: StorageState) => {
    const storage = {
      watch: (onState: (state: StorageState) => void) => {
        tell = onState;
        onState(state);
        return stop;
      },
      choose,
    };
    render({ backend: backendWith({ storage, signOut }) });
  };
  const inUse = () => [...section("Lagring")!.querySelectorAll("[aria-pressed=true]")].map((b) => b.textContent);
  const text = () => section("Lagring")!.textContent;

  it("shows the account in use, with the way out, instead of the account section", async () => {
    open({ mode: "account", email: "agent@example.com", signedIn: true, waiting: 0 });
    expect(section("Konto")).toBeNull();
    expect(inUse()).toEqual(["På ditt kontoAllt finns med när du loggar in på en annan dator."]);
    expect(text()).toContain("agent@example.com");
    expect(text()).not.toMatch(/Utloggad|Logga in|sparade på kontot/);
    await press("Logga ut");
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it("follows the state, and stops when the page closes", async () => {
    open({ mode: "account", email: "agent@example.com", signedIn: true, waiting: 0 });
    act(() => tell({ mode: "account", email: "agent@example.com", signedIn: false, waiting: 3 }));
    expect(text()).toContain("Utloggad");
    expect(text()).toContain("3 ändringar är inte sparade på kontot än");
    expect(button("Logga ut")).toBeUndefined();
    await press("Logga in");
    expect(onSignIn).toHaveBeenCalledTimes(1);
    act(() => tell({ mode: "account", email: "agent@example.com", signedIn: false, waiting: 1 }));
    expect(text()).toContain("1 ändring är inte sparad på kontot än");
    act(() => tell({ mode: "browser", email: null, signedIn: false, waiting: 0 }));
    expect(inUse()).toEqual(["Bara i den här webbläsarenDu behöver inget konto."]);
    expect(text()).not.toMatch(/Utloggad|Logga in|Logga ut|sparad på kontot/);
    act(() => root.unmount());
    expect(stop).toHaveBeenCalledTimes(1);
    root = createRoot(host);
  });

  it("asks for a sign-in before the account can be chosen", async () => {
    open({ mode: "browser", email: null, signedIn: false, waiting: 0 });
    await press("På ditt konto");
    expect(onSignIn).toHaveBeenCalledTimes(1);
    expect(choose).not.toHaveBeenCalled();
  });

  it("changes place, not to the one in use, and says when it failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    open({ mode: "browser", email: "agent@example.com", signedIn: true, waiting: 0 });
    await press("Bara i den här webbläsaren");
    expect(choose).not.toHaveBeenCalled();
    choose.mockRejectedValueOnce(new Error("offline"));
    await press("På ditt konto");
    expect(choose.mock.calls).toEqual([["account"]]);
    expect(status()).toBe("Det gick inte att byta. Försök igen.");
    await press("På ditt konto");
    expect(choose).toHaveBeenCalledTimes(2);
    expect(status()).toBe("");
  });
});

describe("Säkerhetskopia", () => {
  it("warns about clearing cookies on the web page, where the file is the only copy", () => {
    render({ platform: { kind: "web", openLink: () => {} } });
    expect(section("Säkerhetskopia")!.textContent).toContain(
      "Spara dina knappar och mallar i en fil, så att de inte försvinner om du rensar kakorna."
    );
    render({ platform: { kind: "extension", openLink: () => {} } });
    expect(section("Säkerhetskopia")!.textContent).toContain("Spara dina knappar och mallar i en fil.");
    expect(section("Säkerhetskopia")!.textContent).not.toContain("kakor");
  });

  const choose = async (content: string, size?: number) => {
    const input = host.querySelector<HTMLInputElement>("input[type=file]")!;
    const file = new File([content], "sjwizard.json", { type: "application/json" });
    if (size) Object.defineProperty(file, "size", { value: size });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    // The file is read outside the fake clock.
    vi.useRealTimers();
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((done) => setTimeout(done, 30));
    });
    vi.useFakeTimers();
  };
  const file = createBackup(
    { ...stored, userName: "Maja", copyConfig: { notes: stored.copyConfig.notes } },
    { chat: [tpl("a", "Ett"), tpl("b", "Två")], templates: [tpl("c", "Tre")] }
  );

  it("saves everything to a file named after the day", async () => {
    const blobs: Blob[] = [];
    const revoke = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (b: Blob) => (blobs.push(b), "blob:x"), revokeObjectURL: revoke }));
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    render({ templates: { chat: [tpl("a", "Ett")], templates: [] } });
    await press("Spara till fil");
    expect(names).toEqual([`sjwizard-${new Date().toLocaleDateString("sv-SE")}.json`]);
    expect(blobs[0].size).toBeGreaterThan(500);
    pass(2000);
    expect(revoke).toHaveBeenCalledWith("blob:x");
  });

  it("says what will happen first, and does nothing on Avbryt", async () => {
    render({ templates: { chat: [tpl("z", "Ett")], templates: [] } });
    await choose(file);
    expect([...host.querySelectorAll(".t-question li")].map((li) => li.textContent)).toEqual([
      "2 mallar läggs till.",
      "Dina knappar byts ut mot dem i filen.",
      "Ditt namn ändras till Maja.",
    ]);
    expect(document.activeElement).toBe(host.querySelector(".t-question"));
    await press("Avbryt");
    expect(host.querySelector(".t-question")).toBeNull();
    expect(added).toEqual([]);
    expect(patches).toEqual([]);
  });

  it("adds the missing templates and replaces the rest on Läs in", async () => {
    render({ templates: { chat: [tpl("z", "Ett")], templates: [] } });
    await choose(file);
    await press("Läs in");
    expect(added.map(([kind, t]) => [kind, t.contentSE, t.ownerId])).toEqual([
      ["chat", "Två", "me"],
      ["templates", "Tre", "me"],
    ]);
    expect(patches).toEqual([{ userName: "Maja", copyConfig: { ersattning: [], merkostnader: [], ticket: [] } }]);
    expect(status()).toBe("Filen är inläst.");
  });

  it("refuses a broken, a foreign and a huge file without asking anything", async () => {
    render();
    await choose("{");
    expect(status()).toBe("Filen går inte att läsa.");
    await choose("{}");
    expect(status()).toBe("Filen är ingen säkerhetskopia från SJ Wizard.");
    await choose(file, 50_000_000);
    expect(status()).toBe("Filen är för stor.");
    await choose(createBackup(stored, none));
    expect(status()).toBe("Du har redan allt som finns i filen.");
    expect(host.querySelector(".t-question")).toBeNull();
    expect(patches).toEqual([]);
  });

  it("tells when the templates could not be added, and leaves the rest as it was", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render({ backend: backendWith({ addTemplate: () => Promise.reject(new Error("offline")) }) });
    await choose(file);
    await press("Läs in");
    expect(patches).toEqual([]);
    expect(status()).toBe("Några mallar kom inte med. Läs in filen igen.");
  });
});

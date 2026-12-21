// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { CustomButton, FormData, ModuleLayout, UserSettings } from "../types";
import type {
  Backend,
  EditorProps,
  PanelTemplate,
  Platform,
  Session,
  SettingsProps,
  SignInProps,
  StorageState,
  TemplateDraft,
  WelcomeProps,
} from "./ports";

// The whole panel against a backend that keeps what it is given, so that the
// tests can look at what ended up stored and not only at what was called.

const shown = vi.hoisted(() => ({
  editor: null as EditorProps | null,
  editorMounts: 0,
  settings: null as SettingsProps | null,
  welcome: null as WelcomeProps | null,
  guide: null as { step: number; onNext(): void; onSkip(): void } | null,
}));
vi.mock("./Editor", async () => {
  const { useEffect } = await import("react");
  return {
    Editor: (props: EditorProps) => {
      shown.editor = props;
      useEffect(() => {
        shown.editorMounts++;
      }, []);
      return <div data-testid="editor" />;
    },
  };
});
vi.mock("./Settings", () => ({
  Settings: (props: SettingsProps) => {
    shown.settings = props;
    return <div data-testid="settings" />;
  },
}));
vi.mock("./Welcome", () => ({
  Welcome: (props: WelcomeProps) => {
    shown.welcome = props;
    return <div data-testid="welcome" />;
  },
}));

vi.mock("./Guide", async () => {
  const { useEffect } = await import("react");
  return {
    Spotlight: (props: NonNullable<typeof shown.guide>) => {
      useEffect(() => {
        shown.guide = props;
        return () => {
          shown.guide = null;
        };
      });
      return null;
    },
  };
});

import { Panel } from "./Panel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// --- what is stored ---------------------------------------------------------------

const button = (id: string, label: string, text: string, more: Partial<CustomButton> = {}): CustomButton => ({
  id,
  label,
  icon: "CopyIcon",
  type: "copy",
  displayType: "text",
  template: text,
  ...more,
});

const draft = (labelSE: string, contentSE: string, more: Partial<PanelTemplate> = {}): TemplateDraft => ({
  ownerId: "u1",
  visibility: "private",
  labelSE,
  contentSE,
  labelEN: "",
  contentEN: "",
  ...more,
});

const everyModule: ModuleLayout[] = [
  { id: "ersattning" },
  { id: "assistant", isCollapsed: true, height: "400px" },
  { id: "merkostnader" },
  { id: "ticket" },
  { id: "notes" },
  { id: "chat" },
  { id: "templates" },
];

const mySettings = (): UserSettings => ({
  copyConfig: {
    ersattning: [
      button("b1", "Beslut", "@Ärendenummer: @Beslut, tåg @Tågnummer, @Försening min"),
      button("b2", "Tåg", "exempel.se/tag/@Tågnummer", { type: "link" }),
      button("b3", "Underlogg", "@Underärende-ärendenummer @Underärende-beslut", { showMain: true, showSub: true }),
    ],
    ersattning_sub: [button("b4", "Gammal underknapp", "{underarende.ersattning.trainNumber}", { displayType: "icon" })],
  },
  savedLayouts: { "1": everyModule, "2": [{ id: "ticket" }], "3": [] },
  layoutNames: { "1": "EVF", "2": "Chatt", "3": "MK" },
  activeLayoutId: "1",
  userName: "Elin",
  theme: "sj",
  welcomed: true,
  guideSeen: true,
});

const myChat = (): PanelTemplate[] => [
  {
    id: "t1",
    ...draft("Hej", "Hej! Du chattar med @Namn.", { labelEN: "Hello", contentEN: "Hi! About train @Tågnummer." }),
  },
  { id: "t2", ...draft("Hej igen", "Hej igen!") },
  { id: "t3", ...draft("Hejdå", "Hejdå!", { ownerId: "någon annan", visibility: "public" }) },
  { id: "t4", ...draft("Vänta", "Ett ögonblick.") },
];

// --- the outside ------------------------------------------------------------------

type Doc = Record<string, unknown>;
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const isMap = (v: unknown): v is Doc => typeof v === "object" && v !== null && !Array.isArray(v);
const merge = (target: Doc, patch: Doc): Doc => {
  const out = { ...target };
  for (const [key, value] of Object.entries(patch)) {
    out[key] = isMap(value) && isMap(out[key]) ? merge(out[key], value) : value;
  }
  return out;
};

function fakeBackend() {
  const settings: Record<string, UserSettings | null> = { u1: mySettings() };
  const templates: Record<string, PanelTemplate[]> = { chat: myChat(), templates: [] };
  const saves: Partial<UserSettings>[] = [];
  let tellSession: (session: Session | null) => void = () => {};
  let tellStorage: (state: StorageState) => void = () => {};
  let tellSettings: () => void = () => {};
  let failSettings: (error: Error) => void = () => {};
  const tellTemplates: Record<string, () => void> = {};
  let nextId = 1;

  const setTemplates = (kind: string, next: PanelTemplate[]) => {
    templates[kind] = next;
    tellTemplates[kind]?.();
  };
  const backend: Backend = {
    watchSession: (onSession) => {
      tellSession = onSession;
      return () => {};
    },
    SignIn: ({ onDone, onCancel }: SignInProps) => (
      <>
        <button onClick={onDone}>Inloggad</button>
        <button onClick={onCancel}>Avbryt</button>
      </>
    ),
    storage: {
      watch: (onState) => {
        tellStorage = onState;
        return () => {};
      },
      choose: async () => {},
    },
    watchSettings: (uid, onSettings, onError) => {
      const tell = () => onSettings(settings[uid] && clone(settings[uid]));
      tellSettings = tell;
      failSettings = onError;
      return () => {
        if (tellSettings === tell) tellSettings = () => {};
      };
    },
    createSettings: async (uid, created) => {
      settings[uid] = clone(created);
    },
    saveSettings: async (uid, patch) => {
      saves.push(clone(patch));
      settings[uid] = merge((settings[uid] ?? {}) as Doc, clone(patch) as Doc) as unknown as UserSettings;
      tellSettings();
    },
    watchTemplates: (kind, _uid, onTemplates) => {
      const tell = () => onTemplates(clone(templates[kind]));
      tellTemplates[kind] = tell;
      return () => {
        if (tellTemplates[kind] === tell) tellTemplates[kind] = () => {};
      };
    },
    addTemplate: async (kind, added) => {
      const id = `new${nextId++}`;
      setTemplates(kind, [...templates[kind], { ...added, id }]);
      return id;
    },
    updateTemplate: async (kind, id, changed) =>
      setTemplates(
        kind,
        templates[kind].map((t) => (t.id === id ? { ...changed, id } : t))
      ),
    removeTemplate: async (kind, id) =>
      setTemplates(
        kind,
        templates[kind].filter((t) => t.id !== id)
      ),
  };
  return {
    backend,
    settings,
    templates,
    saves,
    session: (session: Session | null) => act(async () => tellSession(session)),
    storage: (state: Partial<StorageState>) =>
      act(async () => tellStorage({ mode: "account", email: "a@b.se", signedIn: true, waiting: 0, ...state })),
    settingsArrive: () => act(async () => tellSettings()),
    settingsFail: () => act(async () => failSettings(new Error("offline"))),
    templatesArrive: () =>
      act(async () => {
        tellTemplates.chat();
        tellTemplates.templates();
      }),
  };
}

const journey = { departureDate: "", departureStation: "", arrivalStation: "", delay: "", producer: "" };
const withSubCases = (forms: FormData): FormData => ({
  ...forms,
  ersattning: {
    ...forms.ersattning,
    caseNumber: "1-100",
    subCases: [
      { ...journey, id: "s1", caseNumbers: ["1-101"], trainNumber: "421", decision: "50%" },
      { ...journey, id: "s2", caseNumbers: ["1-102", "1-103"], trainNumber: "538", decision: "100%" },
    ],
  },
});

let clipboard: string[];
let inserted: string[];
let opened: string[];
let mirrored: PanelTemplate[][];
let chatIsOpen: boolean;
let store: ReturnType<typeof fakeBackend>;
let platform: Platform;
let fromSiebel: (update: (forms: FormData) => FormData) => void;
let host: HTMLElement;
let root: Root;

// --- what a person does -----------------------------------------------------------

const EVF = "Ersättning vid försening";
const CHAT = "Chattmallar";

const all = (selector: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLElement>(selector)];
const named = <T extends HTMLElement = HTMLInputElement>(name: string, within: ParentNode = document) => {
  const found = all("button, input, select, textarea, [role=separator]", within).find(
    (el) => (el.getAttribute("aria-label") ?? el.textContent) === name
  );
  if (!found) throw new Error(`Nothing called "${name}"`);
  return found as T;
};
const module = (title: string) => {
  const found = host.querySelector<HTMLElement>(`section[aria-label="${title}"]`);
  if (!found) throw new Error(`No module ${title}`);
  return found;
};
/** The custom buttons share their names with cells. */
const headOf = (title: string) => module(title).querySelector<HTMLElement>(".p-head")!;
const click = (el: HTMLElement) => act(async () => el.click());
const key = (el: HTMLElement, k: string, more: KeyboardEventInit = {}) =>
  act(async () => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more }));
  });
const type = (el: HTMLElement, value: string) =>
  act(async () => {
    const proto = Object.getPrototypeOf(el) as object;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const day = () => new Date().toLocaleDateString("sv-SE");
const message = () => host.querySelector(".p-message")!.textContent;
const marked = () => all(".is-missing").map((cell) => cell.querySelector("[aria-label]")!.getAttribute("aria-label"));
const rows = (title: string) => all(".p-row", module(title)).map((row) => row.querySelector("button")!.textContent);
const isOpen = (part: "editor" | "settings" | "welcome") => host.querySelector(`[data-testid=${part}]`) !== null;
const layoutOf = (id = "1") => store.settings.u1!.savedLayouts[id];

async function open(options: { arrive?: boolean; kind?: Platform["kind"] } = {}) {
  platform = { ...platform, kind: options.kind ?? "extension" };
  await act(async () => root.render(<Panel backend={store.backend} platform={platform} />));
  await store.session({ uid: "u1", email: "a@b.se" });
  if (options.arrive === false) return;
  await store.settingsArrive();
  await store.templatesArrive();
}

const editButton = async (title: string, label: string) => {
  await click(named(`${title}: knappar och layout`));
  await click(all("[role=menuitem]").find((el) => el.textContent?.startsWith(label))!);
};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  clipboard = [];
  inserted = [];
  opened = [];
  mirrored = [];
  chatIsOpen = true;
  Object.assign(shown, { editor: null, editorMounts: 0, settings: null, welcome: null, guide: null });
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => void clipboard.push(text) },
  });
  store = fakeBackend();
  platform = {
    kind: "extension",
    openLink: (url) => opened.push(url),
    insertIntoChat: async (text) => {
      if (chatIsOpen) inserted.push(text);
      return chatIsOpen;
    },
    siebel: {
      setEnabled: () => {},
      listen: (onForms) => {
        fromSiebel = onForms;
        return () => {};
      },
    },
    mirrorChatTemplates: (templates) => mirrored.push(templates),
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// --- the tests --------------------------------------------------------------------

describe("what comes before the panel", () => {
  it("is a loading screen until the session and the settings are known", async () => {
    await act(async () => root.render(<Panel backend={store.backend} platform={platform} />));
    expect(host.textContent).toBe("Laddar…");
    await store.session(null);
    expect(host.textContent).toBe("Laddar…");
    await store.session({ uid: "u1", email: null });
    expect(host.textContent).toBe("Laddar…");
    await store.settingsArrive();
    expect(module(EVF)).toBeTruthy();
  });

  it("saves nothing, whether the settings are slow or cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await open({ arrive: false });
    await wait(10_000);
    expect(store.saves).toEqual([]);

    await store.settingsFail();
    expect(host.textContent).toContain("Försök igen");
    await wait(10_000);
    await click(named("Försök igen"));
    await store.settingsArrive();
    await wait(10_000);
    expect(module(EVF)).toBeTruthy();
    expect(store.saves).toEqual([]);
  });

  it("is the first visit for somebody new, in the theme being tried", async () => {
    const openSlimWindow = vi.fn();
    platform.openSlimWindow = openSlimWindow;
    store.settings.u1!.welcomed = false;
    await open();
    expect(isOpen("welcome")).toBe(true);
    expect(document.documentElement.dataset.theme).toBe("sj");

    await act(async () => shown.welcome!.onTheme("dark"));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(store.saves).toEqual([]);

    await act(async () => shown.welcome!.onDone({ userName: "Maja", slimWindow: true }));
    expect(store.saves).toEqual([{ userName: "Maja", theme: "dark", welcomed: true }]);
    expect(openSlimWindow).toHaveBeenCalledOnce();
    expect(isOpen("welcome")).toBe(false);
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("shows what it can of settings that are damaged, and stores nothing over them", async () => {
    Object.assign(store.settings.u1!, {
      savedLayouts: { "1": {}, "2": [null, { id: "ticket" }] },
      copyConfig: { ticket: [null, button("b", "Biljettinfo", "x")], notes: "x" },
      layoutNames: { "1": 7, "2": "Chatt" },
      activeLayoutId: "2",
      layoutOrder: "x",
      chatTemplateOrder: 3,
      userName: {},
    });
    await open();
    expect(all("section").map((el) => el.dataset.module)).toEqual(["ticket"]);
    expect(headOf("Biljett").textContent).toContain("Biljettinfo");
    await wait(10_000);
    expect(store.saves).toEqual([]);
  });

  it("has the standard modules when no layout can be read", async () => {
    store.settings.u1!.savedLayouts = { "1": {} } as unknown as UserSettings["savedLayouts"];
    await open();
    expect(all("section")).toHaveLength(6);
  });

  it("says so when something breaks, instead of going blank", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    store.backend.watchSession = () => {
      throw new Error("broken");
    };
    await act(async () => root.render(<Panel backend={store.backend} platform={platform} />));
    expect(host.textContent).toBe("Något gick fel. Dina knappar och mallar finns kvar.Ladda om");
  });

  it("has the standard theme for one that does not exist", async () => {
    store.settings.u1!.theme = "neon";
    await open();
    expect(document.documentElement.dataset.theme).toBe("original");
  });
});

describe("pressing a button", () => {
  it("copies the text filled in, and points out what was empty", async () => {
    await open();
    await type(named("Ärendenummer"), "1-58214412");
    await click(named("Beslut", headOf(EVF)));

    expect(clipboard).toEqual(["1-58214412: AVSLAG, tåg ,  min"]);
    // What there is of it is shown, for as long as what is missing.
    const told = "Kopierat1-58214412: AVSLAG, tåg ,  minSaknas: Tågnummer, Försening";
    expect(message()).toBe(told);
    expect(marked()).toEqual(["Tågnummer", "Försening"]);
    await wait(4000);
    expect(message()).toBe(told);

    await wait(6100);
    expect(message()).toBe("");
    expect(marked()).toEqual([]);
  });

  it("says what it did, for a moment, when nothing was missing", async () => {
    await open();
    await type(named("Ärendenummer"), "1-1");
    await type(named("Tågnummer"), "421");
    await type(named("Försening"), "75");
    const beslut = named("Beslut", headOf(EVF));
    await click(beslut);
    expect(clipboard).toEqual(["1-1: AVSLAG, tåg 421, 75 min"]);
    expect(message()).toBe("Kopierat1-1: AVSLAG, tåg 421, 75 min");
    expect(beslut.className).toContain("is-done");
    await wait(1500);
    expect(beslut.className).not.toContain("is-done");
    // With its name there is still an icon that says what a press does.
    expect(beslut.querySelector("svg")).not.toBeNull();
    await wait(1500);
    expect(message()).toBe("");
  });

  it("has its marks taken away by the next edit", async () => {
    await open();
    await click(named("Beslut", headOf(EVF)));
    expect(marked()).toContain("Tågnummer");
    await type(named("Tågnummer"), "4");
    expect(marked()).toEqual([]);
  });

  it("leaves the clipboard alone when all of it was empty", async () => {
    store.settings.u1!.copyConfig.notes = [button("n", "Notering", "@Anteckningar")];
    await open();
    await click(named("Notering"));
    expect(clipboard).toEqual([]);
    expect(message()).toBe("Fyll i Anteckningar");
  });

  it("opens a link only when its fields are there", async () => {
    await open();
    await click(named("Tåg"));
    expect(opened).toEqual([]);
    expect(message()).toBe("Fyll i Tågnummer");
    expect(marked()).toEqual(["Tågnummer"]);

    await type(named("Tågnummer"), "421");
    await click(named("Tåg"));
    expect(opened).toEqual(["https://exempel.se/tag/421"]);
    expect(message()).toBe("Öppnatexempel.se/tag/421");
  });

  it("opens nothing but web addresses", async () => {
    store.settings.u1!.copyConfig.ersattning = [button("b1", "Fel", "javascript:alert(1)", { type: "link" })];
    await open();
    await click(named("Fel"));
    expect(opened).toEqual([]);
    expect(message()).toBe("Knappens länk är ingen webbadress");
  });
});

describe("underärenden", () => {
  const subRow = (number: string) => host.querySelector<HTMLElement>(`[aria-label="Underärende ${number}"]`)!;

  it("have buttons that write only their own", async () => {
    await open();
    await act(async () => fromSiebel(withSubCases));
    await click(named("Underlogg", subRow("1-101")));
    await click(named("Underlogg", subRow("1-102, 1-103")));
    await click(named("Underlogg", headOf(EVF)));
    expect(clipboard).toEqual(["1-101 50%", "1-102, 1-103 100%", "1-101 50%\n1-102, 1-103 100%"]);
  });

  it("have the buttons of the old list, and the huvudärende does not", async () => {
    await open();
    await act(async () => fromSiebel(withSubCases));
    expect(all("button", headOf(EVF)).map((b) => b.getAttribute("aria-label"))).not.toContain("Gammal underknapp");
    await click(named("Gammal underknapp", subRow("1-102, 1-103")));
    expect(clipboard).toEqual(["538"]);
  });

  it("can be edited, and come back where they were after Ångra", async () => {
    await open();
    await act(async () => fromSiebel(withSubCases));
    expect(named("Huvudärende").value).toBe("1-100");

    await type(named("Underärende-tågnummer", subRow("1-101")), "999");
    await click(named("Ta bort underärendet", subRow("1-101")));
    expect(all(".p-sub")).toHaveLength(1);
    await click(named("Ångra"));
    expect(all(".p-sub").map((row) => named("Underärende-tågnummer", row).value)).toEqual(["999", "538"]);
  });

  it("keep several numbers apart while they are typed", async () => {
    await open();
    await act(async () => fromSiebel(withSubCases));
    await type(named("Underärende-ärendenummer", subRow("1-102, 1-103")), "1-102, 1-104");
    await click(named("Underlogg", subRow("1-102, 1-104")));
    expect(clipboard).toEqual(["1-102, 1-104 100%"]);
  });
});

describe("a cell", () => {
  it("opens its list or its calendar from anywhere in it, but not from the time", async () => {
    await open();
    const opened: string[] = [];
    const pickers = [HTMLInputElement.prototype, HTMLSelectElement.prototype];
    for (const proto of pickers) {
      Object.defineProperty(proto, "showPicker", {
        configurable: true,
        value(this: HTMLElement) {
          opened.push(this.getAttribute("aria-label") ?? this.getAttribute("type") ?? "");
        },
      });
    }
    try {
      const cellOf = (name: string) => named(name, module(EVF)).closest<HTMLElement>(".p-cell")!;
      await click(module(EVF).querySelector("select")!.closest(".p-cell")!.querySelector<HTMLElement>(".p-label")!);
      await click(cellOf("Avgångsdatum").querySelector(".p-label")!);
      await click(named("Avgångsdatum", module(EVF)));
      await click(named("Avgångstid", module(EVF)));
      await click(cellOf("Tågnummer").querySelector(".p-label")!);
      expect(opened).toEqual(["Beslut", "date", "date"]);
    } finally {
      for (const proto of pickers) Reflect.deleteProperty(proto, "showPicker");
    }
  });

  it("shows a value from Siebel that is not among the choices as it is", async () => {
    await open();
    await act(async () =>
      fromSiebel((forms) => ({ ...forms, merkostnader: { ...forms.merkostnader, category: "Taxi" } }))
    );
    expect(named("Kategori").value).toBe("Taxi");
  });

  it("has date and time in two inputs, which one paste fills", async () => {
    store.settings.u1!.copyConfig.ersattning = [button("b", "Tid", "@Avgångsdatum kl @Avgångstid")];
    await open();
    await type(named("Avgångsdatum"), "2026-12-19 08:10");
    expect(named("Avgångsdatum").value).toBe("2026-12-19");
    expect(named("Avgångstid").value).toBe("08:10");
    await type(named("Avgångstid"), "09:30");
    await click(named("Tid"));
    expect(clipboard).toEqual(["2026-12-19 kl 09:30"]);
  });
});

describe("clearing", () => {
  it("can be undone", async () => {
    await open();
    await type(named("Tågnummer"), "421");
    await type(named("Anteckningar"), "Ringer tillbaka");
    await click(named("Rensa", host.querySelector("header")!));
    expect(named("Tågnummer").value).toBe("");
    expect(message()).toBe("RensatÅngra");

    await click(named("Ångra"));
    expect(named("Tågnummer").value).toBe("421");
    expect(named("Anteckningar").value).toBe("Ringer tillbaka");
    expect(message()).toBe("");
  });

  it("keeps its Ångra when something is copied meanwhile", async () => {
    await open();
    await type(named("Anteckningar"), "Ringer tillbaka");
    await click(named("Rensa", host.querySelector("header")!));
    await click(named("Hej igen", module(CHAT)));
    expect(message()).toBe("KopieratHej igen!RensatÅngra");
    await wait(3000);
    expect(message()).toBe("RensatÅngra");
    await click(named("Ångra"));
    expect(named("Anteckningar").value).toBe("Ringer tillbaka");
  });

  it("one module leaves the others, also when undone", async () => {
    await open();
    await type(named("Tågnummer"), "421");
    await click(named("Rensa", module(EVF)));
    await type(named("Anteckningar"), "Skrivet efteråt");
    await click(named("Ångra"));
    expect(named("Tågnummer").value).toBe("421");
    expect(named("Anteckningar").value).toBe("Skrivet efteråt");
  });
});

describe("a change that could not be saved", () => {
  it("is told about until it is closed or something has been saved", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await open();
    const save = store.backend.saveSettings;
    store.backend.saveSettings = async () => {
      throw new Error("offline");
    };
    await click(named("Chatt"));
    expect(message()).toBe("Ändringen gick inte att sparaStäng");
    await click(named("Stäng"));
    expect(message()).toBe("");

    store.backend.saveSettings = save;
    await click(named("MK"));
    store.backend.saveSettings = async () => {
      throw new Error("offline");
    };
    await click(named("EVF"));
    expect(message()).toBe("Ändringen gick inte att sparaStäng");
  });
});

describe("a list", () => {
  it("copies a template, and holds one back that has an empty field", async () => {
    await open();
    await click(named("Hej", module(CHAT)));
    expect(clipboard).toEqual(["Hej! Du chattar med Elin."]);
    expect(message()).toBe("KopieratHej! Du chattar med Elin.");
    await click(named("Hello", module(CHAT)));
    expect(clipboard).toHaveLength(1);
    expect(message()).toBe("Fyll i Tågnummer");
  });

  it("leads to the settings when it is the name that is missing", async () => {
    store.settings.u1!.userName = "";
    await open();
    await click(named("Hej", module(CHAT)));
    expect(clipboard).toEqual([]);
    expect(message()).toBe("Fyll i ditt namnInställningar");
    await click(named("Inställningar", host.querySelector(".p-message")!));
    expect(isOpen("settings")).toBe(true);
  });

  it("types into the chat in insert mode, and says when there is none", async () => {
    localStorage.setItem("sjwizard-chat-click-mode", "insert");
    await open();
    await click(named("Hej igen", module(CHAT)));
    expect(inserted).toEqual(["Hej igen!"]);
    expect(clipboard).toEqual(["Hej igen!"]);
    expect(message()).toBe("Infogat i chattenHej igen!");

    chatIsOpen = false;
    await click(named("Hej igen", module(CHAT)));
    expect(message()).toBe("Ingen chatt är öppen. Texten är kopierad i stället.");

    await click(named("Mallar skrivs in i chatten"));
    expect(localStorage.getItem("sjwizard-chat-click-mode")).toBe("copy");
  });

  it("is used from the search field with the keyboard", async () => {
    await open();
    const search = named("Sök", module(CHAT));
    await type(search, "hej");
    expect(rows(CHAT)).toEqual(["Hej", "Hej igen", "Hejdå"]);
    await key(search, "ArrowDown");
    await key(search, "ArrowDown");
    await key(search, "Enter");
    expect(clipboard).toEqual(["Hejdå!"]);
  });

  it("has a pencil for the owner only, and a disabled cell for a missing language", async () => {
    await open();
    const row = (label: string) => named(label, module(CHAT)).closest<HTMLElement>(".p-row")!;
    expect(row("Vänta").querySelector("[title=Ändra]")).not.toBeNull();
    expect(row("Hejdå").querySelector("[title=Ändra]")).toBeNull();
    expect(named<HTMLButtonElement>("Mallen har ingen engelsk text", row("Vänta")).disabled).toBe(true);
  });

  it("opens for two matches when it is collapsed, without changing the saved layout", async () => {
    const collapsed = [{ id: "chat", isCollapsed: true }];
    store.settings.u1!.savedLayouts["1"] = clone(collapsed);
    await open();
    expect(all(".p-body")).toHaveLength(0);

    const search = named("Sök", module(CHAT));
    await type(search, "hej");
    expect(rows(CHAT).slice(0, 2)).toEqual(["Hej", "Hej igen"]);
    expect(host.querySelector<HTMLElement>(".p-body")!.style.flexBasis).toBe("49px"); // two rows and their line
    expect(named(CHAT).getAttribute("aria-expanded")).toBe("false");

    await type(search, "");
    expect(all(".p-body")).toHaveLength(0);
    await wait(5000);
    expect(store.saves).toEqual([]);
    expect(layoutOf()).toEqual(collapsed);
  });
});

describe("the layout", () => {
  const edge = (title: string) => named(`Höjd, ${title}`);
  const pointer = (el: HTMLElement, kind: string, clientY: number) =>
    act(async () => {
      el.dispatchEvent(new MouseEvent(kind, { bubbles: true, clientY, button: 0 }));
    });
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 100 });
  });
  afterEach(() => {
    delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
  });

  it("stores a dragged height once, as bodyHeight", async () => {
    await open();
    const handle = edge("Noteringar");
    const body = module("Noteringar").querySelector<HTMLElement>(".p-body")!;
    await pointer(handle, "pointerdown", 500);
    for (const y of [510, 530, 560]) await pointer(handle, "pointermove", y);
    expect(body.style.flexBasis).toBe("160px");
    await wait(5000);
    expect(store.saves).toEqual([]);

    await pointer(handle, "pointerup", 560);
    await wait(5000);
    expect(store.saves).toHaveLength(1);
    expect(layoutOf().find((m) => m.id === "notes")).toEqual({ id: "notes", bodyHeight: 160 });
    expect(body.style.flexBasis).toBe("160px");
  });

  it("gets no shorter than a row, and back by double click", async () => {
    await open();
    const handle = edge("Noteringar");
    await pointer(handle, "pointerdown", 500);
    await pointer(handle, "pointermove", 10);
    await pointer(handle, "pointerup", 10);
    await wait(1000);
    expect(layoutOf().find((m) => m.id === "notes")!.bodyHeight).toBe(33);

    await pointer(handle, "dblclick", 10);
    await wait(1000);
    expect(layoutOf().find((m) => m.id === "notes")).toEqual({ id: "notes" });
  });

  it("takes a height from the arrow keys too", async () => {
    await open();
    const handle = edge(CHAT);
    expect(handle.getAttribute("aria-orientation")).toBe("horizontal");
    await key(handle, "ArrowDown");
    await key(handle, "ArrowDown");
    expect(handle.getAttribute("aria-valuenow")).toBe("116");
    await key(handle, "ArrowUp");
    await wait(1000);
    expect(layoutOf().find((m) => m.id === "chat")!.bodyHeight).toBe(108);
    await key(handle, "Delete");
    await wait(1000);
    expect(layoutOf().find((m) => m.id === "chat")).toEqual({ id: "chat" });
  });

  it("keeps modules it does not know, and their old sizes", async () => {
    await open();
    expect(all("section", host)).toHaveLength(6);
    await click(named("Biljett"));
    await click(named("Noteringar: knappar och layout"));
    await click(named("Halv"));
    await click(named("Merkostnader: knappar och layout"));
    await click(named("Ta bort modul"));
    await wait(1000);
    expect(layoutOf()).toEqual([
      { id: "ersattning" },
      { id: "assistant", isCollapsed: true, height: "400px" },
      { id: "ticket", isCollapsed: true },
      { id: "notes", span: "1/2" },
      { id: "chat" },
      { id: "templates" },
    ]);

    await click(named("+ Modul"));
    await click(named("Merkostnader"));
    await wait(1000);
    expect(layoutOf().at(-1)).toEqual({ id: "merkostnader", isCollapsed: false });
  });

  it("moves a module from the keyboard, past one it does not show", async () => {
    await open();
    await key(named("Merkostnader"), "ArrowUp", { altKey: true });
    await wait(1000);
    const order = layoutOf().map((m) => m.id);
    expect(order.filter((id) => id !== "assistant").slice(0, 3)).toEqual(["merkostnader", "ersattning", "ticket"]);
    expect(order).toHaveLength(7);
  });

  it("is renamed by double click", async () => {
    await open();
    await pointer(named("EVF"), "dblclick", 0);
    await type(named("Layoutens namn"), "Mejl");
    await key(named("Layoutens namn"), "Enter");
    expect(store.settings.u1!.layoutNames).toEqual({ "1": "Mejl", "2": "Chatt", "3": "MK" });
  });

  it("has menus that close on Escape and on a click outside", async () => {
    await open();
    const dots = named("Biljett: knappar och layout");
    await click(dots);
    expect(all("[role=menu]")).toHaveLength(1);
    await key(document.activeElement as HTMLElement, "Escape");
    expect(all("[role=menu]")).toHaveLength(0);
    expect(document.activeElement).toBe(dots);

    await click(dots);
    await pointer(host, "pointerdown", 0);
    expect(all("[role=menu]")).toHaveLength(0);
  });
});

describe("dragging", () => {
  // jsdom has no layout, so the rows are placed here: 25 px apart, in order.
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const place = [...(this.parentElement?.children ?? [])].indexOf(this);
      return new DOMRect(0, Math.max(0, place) * 25, 200, 24);
    });
  });
  const drag = async (el: HTMLElement, from: number, to: number) => {
    const send = (target: EventTarget, kind: string, clientY: number) =>
      act(async () => {
        target.dispatchEvent(new PointerEvent(kind, { bubbles: true, isPrimary: true, button: 0, clientX: 50, clientY }));
        await vi.advanceTimersByTimeAsync(20);
      });
    await send(el, "pointerdown", from);
    for (const y of [from + (to - from) / 2, to]) await send(document, "pointermove", y);
    await send(document, "pointerup", to);
    await wait(100); // the click that ends a drag is swallowed for a moment
  };

  it("a chat template saves the order, but not while searching", async () => {
    await open();
    await drag(named("Hej", module(CHAT)), 10, 62);
    expect(store.settings.u1!.chatTemplateOrder).toEqual(["t2", "t3", "t1", "t4"]);
    expect(clipboard).toEqual([]);

    await type(named("Sök", module(CHAT)), "hej");
    await drag(named("Hej igen", module(CHAT)), 10, 62);
    expect(store.settings.u1!.chatTemplateOrder).toEqual(["t2", "t3", "t1", "t4"]);
  });
});

describe("the layouts", () => {
  const header = () => host.querySelector<HTMLElement>("header")!;
  const oneLayout = () => {
    store.settings.u1!.savedLayouts = { "1": everyModule };
    store.settings.u1!.layoutNames = {};
  };

  it("are one by name only, until another is added", async () => {
    oneLayout();
    await open();
    expect(all("[aria-pressed]", header()).map((b) => b.textContent)).not.toContain("Standard");
    expect(header().textContent).toContain("Standard");

    await click(named("Ny layout"));
    await type(named("Layoutens namn"), " Mejl ");
    await key(named("Layoutens namn"), "Enter");
    expect(all(".p-layout", header()).map((b) => [b.textContent, b.getAttribute("aria-pressed")])).toEqual([
      ["Standard", "false"],
      ["Mejl", "true"],
    ]);
    await click(named("Standard"));
    expect(store.settings.u1!.activeLayoutId).toBe("1");
  });

  it("are not added without a name, or after Escape", async () => {
    oneLayout();
    await open();
    await click(named("Ny layout"));
    await key(named("Layoutens namn"), "Enter");
    await click(named("Ny layout"));
    await type(named("Layoutens namn"), "Mejl");
    await key(named("Layoutens namn"), "Escape");
    expect(named("Ny layout")).toBeTruthy();
    expect(store.saves).toEqual([]);
  });

  it("are removed from the settings, with a way back, but never the last", async () => {
    await open();
    await click(named("Inställningar"));
    await act(async () => shown.settings!.onRemoveLayout!("2"));
    expect(shown.settings!.layouts.map((l) => l.name)).toEqual(["EVF", "MK"]);
    expect(message()).toBe("Chatt är borttagenÅngra");
    await click(named("Ångra"));
    expect(shown.settings!.layouts.map((l) => l.name)).toEqual(["EVF", "Chatt", "MK"]);

    await act(async () => shown.settings!.onRemoveLayout!("2"));
    await act(async () => shown.settings!.onRemoveLayout!("3"));
    expect(shown.settings!.layouts).toHaveLength(1);
    expect(shown.settings!.onRemoveLayout).toBeUndefined();
  });

  const on = () => host.querySelector<HTMLElement>('header .p-layout[aria-pressed="true"]')?.textContent;

  it("are one per window, so that another window switching leaves this one", async () => {
    await open();
    store.settings.u1!.activeLayoutId = "2";
    await store.settingsArrive();
    expect(on()).toBe("EVF");

    await click(named("MK"));
    expect(on()).toBe("MK");
    expect(store.settings.u1!.activeLayoutId).toBe("3");
  });

  it("stay as they were in a window that is reloaded", async () => {
    await open();
    await click(named("Chatt"));
    store.settings.u1!.activeLayoutId = "3";
    await act(async () => root.unmount());
    root = createRoot(host);
    await open();
    expect(on()).toBe("Chatt");
  });

  it("stay as they were in a reloaded window that never switched", async () => {
    await open();
    store.settings.u1!.activeLayoutId = "2";
    await store.settingsArrive();
    await act(async () => root.unmount());
    root = createRoot(host);
    await open();
    expect(on()).toBe("EVF");
  });

  it("start a new window where the last switch went", async () => {
    await open();
    await click(named("Chatt"));
    await act(async () => root.unmount());
    sessionStorage.clear();
    root = createRoot(host);
    await open();
    expect(on()).toBe("Chatt");
  });

  it("follow the stored one when the window's own is removed elsewhere", async () => {
    await open();
    await click(named("MK"));
    store.settings.u1!.layoutOrder = ["1", "2"];
    store.settings.u1!.activeLayoutId = "2";
    await store.settingsArrive();
    expect(on()).toBe("Chatt");
  });
});

describe("Noteringar", () => {
  const rowsOfGrid = () => host.querySelector<HTMLElement>("main")!.style.gridTemplateRows;

  it("has the row that takes what the others leave", async () => {
    await open();
    expect(rowsOfGrid()).toBe("repeat(3, auto) 1fr");
    await click(named("Noteringar"));
    expect(rowsOfGrid()).toBe("");
  });

  it("lets go of it while its edge is dragged, so that the edge follows", async () => {
    await open();
    const edge = named("Höjd, Noteringar");
    const pointer = (kind: string, clientY: number) =>
      act(async () => void edge.dispatchEvent(new MouseEvent(kind, { bubbles: true, clientY, button: 0 })));
    await pointer("pointerdown", 500);
    await pointer("pointermove", 480);
    expect(rowsOfGrid()).toBe("");
    await pointer("pointercancel", 480);
    expect(rowsOfGrid()).toBe("repeat(3, auto) 1fr");
  });

  it("does not while the editor is open", async () => {
    await open();
    await click(named("Ändra Vänta"));
    expect(rowsOfGrid()).toBe("");
  });
});

/** A window whose width can be changed. */
function stubWidth(isWide: boolean) {
  const listeners = new Set<() => void>();
  let wide = isWide;
  vi.stubGlobal("matchMedia", (media: string) => ({
    media,
    get matches() {
      return media === "(min-width: 900px)" && wide;
    },
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }));
  return (next: boolean) =>
    act(async () => {
      wide = next;
      listeners.forEach((listener) => listener());
    });
}

describe("a wide window", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("has the settings beside the panel, and no button for them", async () => {
    const setWide = stubWidth(true);
    await open();
    expect(shown.settings!.embedded).toBe(true);
    expect(() => named("Inställningar")).toThrow();
    expect(all("main > section", host)).toHaveLength(6);

    await setWide(false);
    expect(isOpen("settings")).toBe(false);
    await click(named("Inställningar"));
    expect(shown.settings!.embedded).toBe(false);
  });

  it("can be made slim and wide again without losing the editor", async () => {
    const setWide = stubWidth(true);
    await open();
    await type(named("Sök", module(CHAT)), "hej");
    await type(named("Tågnummer"), "421");
    const searched = named("Sök", module(CHAT));
    await setWide(false);
    expect(named("Sök", module(CHAT))).toBe(searched);

    await editButton(EVF, "Beslut");
    await setWide(true);
    await setWide(false);
    expect(isOpen("editor")).toBe(true);
    expect(shown.editorMounts).toBe(1);
    expect(shown.editor!.ctx.forms.ersattning.trainNumber).toBe("421");
  });
});

describe("the first visit turning into the panel", () => {
  afterEach(() => {
    delete (document as { startViewTransition?: unknown }).startViewTransition;
    delete document.documentElement.dataset.morphing;
  });

  it("is marked while it moves, and the guide waits for the end of it", async () => {
    store.settings.u1!.welcomed = false;
    store.settings.u1!.guideSeen = false;
    await open();
    let finish = () => {};
    Object.assign(document, {
      startViewTransition: (change: () => void) => {
        change();
        return { ready: Promise.resolve(), finished: new Promise<void>((resolve) => (finish = resolve)) };
      },
    });
    await act(async () => shown.welcome!.onDone({ userName: "Maja", slimWindow: false }));
    expect(module(EVF)).toBeTruthy();
    expect(document.documentElement.hasAttribute("data-morphing")).toBe(true);
    expect(shown.guide).toBeNull();

    await act(async () => finish());
    expect(document.documentElement.hasAttribute("data-morphing")).toBe(false);
    expect(shown.guide!.step).toBe(0);
  });

  it("just switches in a browser that cannot", async () => {
    store.settings.u1!.welcomed = false;
    await open();
    await act(async () => shown.welcome!.onDone({ userName: "Maja", slimWindow: false }));
    expect(module(EVF)).toBeTruthy();
    expect(document.documentElement.hasAttribute("data-morphing")).toBe(false);
  });
});

describe("the keyboard's place", () => {
  it("is back at the pencil when the editor closes", async () => {
    await open();
    named("Ändra Hej igen").focus();
    await click(named("Ändra Hej igen"));
    await act(async () => shown.editor!.onClose());
    expect(document.activeElement).toBe(named("Ändra Hej igen"));
  });

  it("is at the module's menu when what was edited has no button of its own", async () => {
    await open();
    await click(named("Ändra Hej igen"));
    await act(async () => shown.editor!.onDelete!());
    expect(document.activeElement).toBe(named(`${CHAT}: knappar och layout`));
    await editButton(EVF, "Beslut");
    await act(async () => shown.editor!.onClose());
    expect(document.activeElement).toBe(named(`${EVF}: knappar och layout`));
  });

  it("stays at the menu's button when something in it is chosen", async () => {
    await open();
    const dots = named(`${EVF}: knappar och layout`);
    await click(dots);
    await click(named("Halv"));
    expect(document.activeElement).toBe(dots);
  });
});

describe("the guide", () => {
  const guideSaves = () => store.saves.filter((patch) => "guideSeen" in patch);
  beforeEach(() => {
    store.settings.u1!.guideSeen = false;
  });

  it("goes from the pencil through the editor to the buttons, and is then done with", async () => {
    await open();
    expect(shown.guide!.step).toBe(0);
    const pencil = host.querySelector<HTMLElement>("[data-guide=edit-template]")!;
    expect(pencil.getAttribute("aria-label")).toBe("Ändra Hej");
    expect(host.querySelector("[data-guide=edit-buttons]")!.getAttribute("aria-label")).toContain(EVF);

    await act(async () => shown.guide!.onNext());
    expect(shown.guide).toBeNull();
    expect(shown.editor!.target).toMatchObject({ kind: "chat", template: { id: "t1" } });
    expect(shown.editor!.guide).toBe(true);

    await act(async () => shown.editor!.onGuideDone(true));
    expect(isOpen("editor")).toBe(false);
    expect(shown.guide!.step).toBe(4);
    expect(guideSaves()).toEqual([]);

    await act(async () => shown.guide!.onNext());
    expect(shown.guide).toBeNull();
    expect(guideSaves()).toEqual([{ guideSeen: true }]);
    expect(store.templates.chat).toEqual(myChat());
  });

  it("goes on when the pencil is clicked, and ends with the menu it points at", async () => {
    await open();
    await click(named("Ändra Hej"));
    expect(shown.editor!.guide).toBe(true);
    await act(async () => shown.editor!.onGuideDone(true));
    await click(host.querySelector<HTMLElement>("[data-guide=edit-buttons]")!);
    expect(shown.guide).toBeNull();
    expect(all("[role=menu]")).toHaveLength(1);
    expect(guideSaves()).toHaveLength(1);
  });

  it("can be skipped at any step, and does not come back", async () => {
    await open();
    await act(async () => shown.guide!.onSkip());
    expect(shown.guide).toBeNull();
    expect(guideSaves()).toHaveLength(1);
    await click(named("Ändra Hej"));
    expect(shown.editor!.guide).toBe(false);
  });

  it("leaves the editor open when skipped there", async () => {
    await open();
    await act(async () => shown.guide!.onNext());
    await act(async () => shown.editor!.onGuideDone(false));
    expect(isOpen("editor")).toBe(true);
    expect(shown.editor!.guide).toBe(false);
    expect(shown.editorMounts).toBe(1);
    expect(guideSaves()).toHaveLength(1);
  });

  it("has only its last step without a template to change", async () => {
    store.templates.chat = myChat().filter((t) => t.ownerId !== "u1");
    await open();
    expect(shown.guide!.step).toBe(4);
  });

  it("is over here too when another window is done with it", async () => {
    await open();
    expect(shown.guide!.step).toBe(0);
    store.settings.u1!.guideSeen = true;
    await store.settingsArrive();
    expect(shown.guide).toBeNull();
    expect(guideSaves()).toEqual([]);
  });

  it("takes its editor with it then", async () => {
    await open();
    await act(async () => shown.guide!.onNext());
    expect(isOpen("editor")).toBe(true);
    store.settings.u1!.guideSeen = true;
    await store.settingsArrive();
    expect(isOpen("editor")).toBe(false);
  });

  it("is left to the slim window when the first visit goes on there", async () => {
    store.settings.u1!.welcomed = false;
    platform.openSlimWindow = () => {};
    await open();
    await act(async () => shown.welcome!.onDone({ userName: "Maja", slimWindow: true }));
    expect(module(EVF)).toBeTruthy();
    expect(shown.guide).toBeNull();
  });

  it("is run again from the settings, without being saved again", async () => {
    store.settings.u1!.guideSeen = true;
    await open();
    expect(shown.guide).toBeNull();
    await click(named("Inställningar"));
    await act(async () => shown.settings!.onReplayGuide());
    expect(isOpen("settings")).toBe(false);
    expect(shown.guide!.step).toBe(0);
    await act(async () => shown.guide!.onSkip());
    expect(guideSaves()).toEqual([]);
  });
});

describe("the copy for the autocomplete", () => {
  it("is filled in, and leaves out a language with an empty field", async () => {
    store.settings.u1!.chatTemplateOrder = ["t4", "t1"];
    await open({ arrive: false });
    await store.settingsArrive();
    await wait(5000);
    expect(mirrored).toEqual([]); // the templates are not read yet

    await store.templatesArrive();
    await wait(1000);
    expect(mirrored).toHaveLength(1);
    expect(mirrored[0].map((t) => t.id)).toEqual(["t4", "t1", "t2", "t3"]);
    expect(mirrored[0][1]).toMatchObject({ contentSE: "Hej! Du chattar med Elin.", contentEN: "" });

    for (const typed of ["4", "42", "421"]) await type(named("Tågnummer"), typed);
    await wait(1000);
    expect(mirrored).toHaveLength(2);
    expect(mirrored[1][1].contentEN).toBe("Hi! About train 421.");
  });

  it("waits for the settings, without which every greeting would lack its name", async () => {
    await open({ arrive: false });
    await store.templatesArrive();
    await wait(5000);
    expect(mirrored).toEqual([]);
  });
});

describe("the editor", () => {
  it("takes the place of the lists, and is told which fields are clicked", async () => {
    await open();
    await act(async () => fromSiebel(withSubCases));
    await editButton(EVF, "Beslut");
    expect(isOpen("editor")).toBe(true);
    const forms = host.querySelector<HTMLElement>("[data-guide=forms]")!;
    expect(all("section", forms).map((s) => s.getAttribute("aria-label"))).toEqual([
      EVF,
      "Merkostnader",
      "Biljett",
      "Noteringar",
    ]);
    expect(all("section", host)).toHaveLength(4);

    const picked = vi.fn();
    const stop = shown.editor!.onFieldPicked(picked);
    for (const name of ["@Beslut", "@Underärende-beslut", "@Huvudärende", "@Avgångstid"]) await click(named(name));
    expect(picked.mock.calls.flat()).toEqual(["Beslut", "Underärende-beslut", "Huvudärende", "Avgångstid"]);
    stop();
    await click(named("@Beslut"));
    expect(picked).toHaveBeenCalledTimes(4);

    await act(async () => shown.editor!.onClose());
    expect(isOpen("editor")).toBe(false);
    expect(module(CHAT)).toBeTruthy();
  });

  it("has an example underärende to click, which is never in the forms", async () => {
    await open();
    await editButton(EVF, "Beslut");
    const picked = vi.fn();
    shown.editor!.onFieldPicked(picked);
    expect(all(".is-example")[0].textContent).toContain("UnderärendeÄrendenummerBeslutTågnummerDatumTid");
    await click(named("@Underärende-avgångstid"));
    expect(picked).toHaveBeenCalledWith("Underärende-avgångstid");
    expect(shown.editor!.ctx.forms.ersattning.subCases).toEqual([]);

    await act(async () => shown.editor!.onClose());
    expect(all(".is-example")).toHaveLength(0);
    await click(named("Ändra Vänta"));
    expect(all(".is-example")).toHaveLength(0); // a template has no use for one
  });

  it("has no example on the web, where there are no underärenden", async () => {
    await open({ kind: "web" });
    await editButton(EVF, "Beslut");
    expect(isOpen("editor")).toBe(true);
    expect(all(".is-example")).toHaveLength(0);
  });

  it("shows the module whose button it is, also when that is collapsed", async () => {
    store.settings.u1!.savedLayouts["1"] = everyModule.map((m) => ({ ...m, isCollapsed: true }));
    await open();
    await editButton(EVF, "Beslut");
    expect(all(".p-body", module(EVF))).toHaveLength(1);
    expect(all(".p-body", module("Biljett"))).toHaveLength(0);
    await wait(5000);
    expect(store.saves).toEqual([]);
  });

  it("saves a button to the list it came from, and a new one as the huvudärende's", async () => {
    await open();
    await editButton(EVF, "Gammal underknapp");
    await act(() => shown.editor!.onSaveButton(button("b4", "Ändrad", "x")));
    expect(store.settings.u1!.copyConfig.ersattning_sub!.map((b) => b.label)).toEqual(["Ändrad"]);
    expect(store.settings.u1!.copyConfig.ersattning).toHaveLength(3);
    expect(isOpen("editor")).toBe(false);

    await editButton("Biljett", "+ Ny knapp");
    expect(shown.editor!.onDelete).toBeUndefined();
    await act(() => shown.editor!.onSaveButton(button("ny", "Ny", "@Kortnummer")));
    expect(store.settings.u1!.copyConfig.ticket).toEqual([
      { ...button("ny", "Ny", "@Kortnummer"), showMain: true, showSub: false },
    ]);
  });

  it("has nothing undefined in what it stores, which Firestore refuses", async () => {
    const save = vi.spyOn(store.backend, "saveSettings");
    await open();
    await editButton(EVF, "Beslut");
    await act(() => shown.editor!.onSaveButton(button("b1", "B", "x", { showMain: undefined, showSub: undefined })));
    const saved = save.mock.calls[0][1].copyConfig!.ersattning![0];
    expect(Object.keys(saved).sort()).toEqual(["displayType", "icon", "id", "label", "template", "type"]);
  });

  it("deletes a button, which Ångra puts back where it was", async () => {
    await open();
    await editButton(EVF, "Tåg");
    const { onDelete, onClose } = shown.editor!;
    await act(async () => {
      await onDelete!();
      onClose(); // as the editor does, even when the panel has taken it away
    });
    const ids = () => store.settings.u1!.copyConfig.ersattning!.map((b) => b.id);
    expect(ids()).toEqual(["b1", "b3"]);
    expect(message()).toBe("Tåg är borttagenÅngra");
    await click(named("Ångra"));
    expect(ids()).toEqual(["b1", "b2", "b3"]);
  });

  it("deletes a template, which Ångra puts back in its place in the order", async () => {
    store.settings.u1!.chatTemplateOrder = ["t4", "t2", "t1", "t3"];
    await open();
    await click(named("Ändra Hej igen"));
    await act(() => shown.editor!.onDelete!());
    expect(rows(CHAT)).toEqual(["Vänta", "Hej", "Hejdå"]);
    await click(named("Ångra"));
    expect(rows(CHAT)).toEqual(["Vänta", "Hej igen", "Hej", "Hejdå"]);
  });

  it("is not closed by the end of an editor before it", async () => {
    await open();
    await click(named("Ändra Vänta"));
    const { onClose } = shown.editor!;
    await act(async () => onClose());
    await click(named("Ändra Hej igen"));
    await act(async () => onClose());
    expect(isOpen("editor")).toBe(true);
  });

  it("stays open when the save fails", async () => {
    await open();
    await click(named("Ny mall", module(CHAT)));
    store.backend.addTemplate = async () => {
      throw new Error("offline");
    };
    await act(async () => {
      await expect(shown.editor!.onSaveTemplate(draft("Ny", "Text"))).rejects.toThrow("offline");
    });
    expect(isOpen("editor")).toBe(true);
  });

  it("gives a new template its owner", async () => {
    await open();
    await click(named("Ny mall", module(CHAT)));
    await act(() => shown.editor!.onSaveTemplate(draft("Ny", "Text", { ownerId: "" })));
    expect(store.templates.chat.at(-1)).toMatchObject({ labelSE: "Ny", ownerId: "u1" });
  });
});

describe("being signed out", () => {
  const bar = () => host.querySelector(".p-reminder");

  it("is a bar that can be closed, until it happens again", async () => {
    await open();
    await store.storage({ signedIn: true });
    expect(bar()).toBeNull();
    await store.storage({ signedIn: false });
    expect(bar()!.textContent).toBe("Du är utloggad. Ändringar sparas bara här.Logga in");

    await click(named("Stäng", bar()!));
    expect(bar()).toBeNull();
    await store.storage({ signedIn: false, waiting: 2 });
    expect(bar()).toBeNull();

    await store.storage({ signedIn: true });
    await store.storage({ signedIn: false });
    expect(bar()).not.toBeNull();
  });

  it("is nothing to mention when everything is kept in the browser", async () => {
    await open();
    await store.storage({ mode: "browser", email: null, signedIn: false });
    expect(bar()).toBeNull();
  });

  it("has a sign-in over the panel, which Escape closes and nothing else", async () => {
    await open();
    await store.storage({ signedIn: false });
    const sheet = () => host.querySelector<HTMLElement>("[role=dialog]");
    await click(named("Logga in"));
    expect(sheet()).not.toBeNull();

    const under = vi.fn();
    document.addEventListener("keydown", under);
    await key(sheet()!, "Escape");
    document.removeEventListener("keydown", under);
    expect(sheet()).toBeNull();
    expect(under).not.toHaveBeenCalled();

    await click(named("Inställningar"));
    await act(async () => shown.settings!.onSignIn());
    expect(sheet()).not.toBeNull();
    await click(named("Inloggad"));
    expect(sheet()).toBeNull();
    expect(isOpen("settings")).toBe(true);
  });

  it("leaves an open editor and the forms alone", async () => {
    await open();
    await type(named("Tågnummer"), "421");
    await click(named("Ändra Vänta"));
    await store.storage({ signedIn: false });
    await store.session({ uid: "u1", email: null });
    expect(bar()).not.toBeNull();
    expect(isOpen("editor")).toBe(true);
    expect(shown.editorMounts).toBe(1);
    expect(shown.editor!.ctx.forms.ersattning.trainNumber).toBe("421");
  });
});

describe("another account", () => {
  it("brings its own buttons and templates, and keeps what is in the forms", async () => {
    store.settings.u2 = { ...mySettings(), copyConfig: {}, userName: "Maja" };
    await open();
    await type(named("Tågnummer"), "421");
    await click(named("Ändra Vänta"));

    await store.session({ uid: "u2", email: "c@d.se" });
    expect(host.textContent).toBe("Laddar…");
    await store.settingsArrive();
    expect(isOpen("editor")).toBe(false);
    expect(rows(CHAT)).toEqual([]);
    expect(() => named("Tåg")).toThrow();
    expect(named("Tågnummer").value).toBe("421");
  });
});

describe("signing in from the first visit", () => {
  const someone = (more: Partial<UserSettings>) => ({ ...mySettings(), ...more });
  /** The browser's own first visit, with an account ready on the other side. */
  async function visit(account: UserSettings) {
    store.settings.u1 = someone({ welcomed: false, userName: "", theme: "sj" });
    store.settings.u2 = account;
    await act(async () => root.render(<Panel backend={store.backend} platform={platform} />));
    await store.session({ uid: "u1", email: null });
    await store.settingsArrive();
    await store.templatesArrive();
    await act(async () => shown.welcome!.onTheme("dark"));
  }
  const arrive = async () => {
    await store.session({ uid: "u2", email: "a@b.se" });
    await store.settingsArrive();
    await store.templatesArrive();
  };

  it("goes straight on with a new account, name and theme included", async () => {
    await visit(someone({ welcomed: false, userName: "", theme: "sj" }));
    await act(async () => shown.welcome!.onSignIn!({ isNew: true, userName: "Maja" }));
    expect(host.querySelector("[role=dialog]")!.getAttribute("aria-label")).toBe("Skapa konto");
    await click(named("Inloggad"));
    await arrive();
    expect(isOpen("welcome")).toBe(false);
    expect(module(EVF)).toBeTruthy();
    expect(store.saves).toEqual([{ userName: "Maja", theme: "dark", welcomed: true }]);
    expect(store.settings.u2).toMatchObject({ userName: "Maja", theme: "dark", welcomed: true });
  });

  it("changes nothing in an account that has been in use, not even its theme", async () => {
    await visit(someone({ userName: "Elin", theme: "light" }));
    await act(async () => shown.welcome!.onSignIn!({ isNew: false, userName: "Maja" }));
    await click(named("Inloggad"));
    await arrive();
    expect(module(EVF)).toBeTruthy();
    expect(store.saves).toEqual([]);
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("asks for the name if there was none, and no longer about an account", async () => {
    await visit(someone({ welcomed: false, userName: "" }));
    await act(async () => shown.welcome!.onSignIn!({ isNew: false, userName: "" }));
    await click(named("Inloggad"));
    await arrive();
    expect(isOpen("welcome")).toBe(true);
    expect(shown.welcome!.onSignIn).toBeUndefined();
    expect(store.saves).toEqual([]);
  });

  it("is back at the first visit when the form is left", async () => {
    await visit(someone({ welcomed: false }));
    await act(async () => shown.welcome!.onSignIn!({ isNew: true, userName: "Maja" }));
    await click(named("Avbryt"));
    expect(isOpen("welcome")).toBe(true);
    await arrive();
    expect(store.saves).toEqual([]);
  });
});

describe("the date", () => {
  const leave = (el: HTMLElement) => act(async () => void el.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
  const comeBack = () => act(async () => void window.dispatchEvent(new Event("focus")));

  it.each(["web", "extension"] as const)("is today's again when emptied or cleared (%s)", async (kind) => {
    await open({ kind });
    await type(named("Avgångsdatum"), "2026-01-02");
    await type(named("Avgångstid"), "08:10");
    await type(named("Avgångsdatum"), "");
    // Not while it is being written.
    expect(named("Avgångsdatum").value).toBe("");
    await leave(named("Avgångsdatum"));
    expect([named("Avgångsdatum").value, named("Avgångstid").value]).toEqual([day(), "08:10"]);

    await type(named("Avgångsdatum"), "2026-01-02");
    await leave(named("Avgångsdatum"));
    expect(named("Avgångsdatum").value).toBe("2026-01-02");
    await click(named("Rensa", headOf(EVF)));
    expect(named("Avgångsdatum").value).toBe(day());
  });

  it.each(["web", "extension"] as const)("follows the days while there is no case (%s)", async (kind) => {
    await open({ kind });
    const first = day();
    vi.setSystemTime(Date.now() + 86_400_000);
    await comeBack();
    expect(day()).not.toBe(first);
    expect(named("Avgångsdatum").value).toBe(day());
  });

  it("stays with a case, and stays when somebody wrote it", async () => {
    await open({ kind: "web" });
    const first = day();
    await type(named("Ärendenummer"), "1-1");
    vi.setSystemTime(Date.now() + 86_400_000);
    await comeBack();
    expect(named("Avgångsdatum").value).toBe(first);

    await click(named("Rensa", headOf(EVF)));
    await type(named("Avgångsdatum"), "2026-01-02");
    await comeBack();
    expect(named("Avgångsdatum").value).toBe("2026-01-02");
  });
});

describe("the forms", () => {
  it("claim nothing on the web that nobody chose", async () => {
    await open({ kind: "web" });
    const cells = [named("Avgångstid"), ...all("select")] as (HTMLInputElement | HTMLSelectElement)[];
    expect(cells.map((el) => el.value)).toEqual(["", "", "", ""]);
    expect(named("Avgångsdatum").value).toBe(day());
    await type(named("Ärendenummer"), "1-1");
    await click(named("Beslut", headOf(EVF)));
    expect(message()).toContain("Saknas: Beslut");
    // One chosen by mistake can be taken back.
    expect([...all("select")[0].querySelectorAll("option")].map((o) => o.value)).toEqual(["", "AVSLAG", "25%", "50%", "75%", "100%"]);
    await click(named("Rensa"));
    expect(cells.map((el) => el.value)).toEqual(["", "", "", ""]);
  });

  it("start with the usual in the extension, where Siebel fills in the rest", async () => {
    await open();
    expect((all("select") as HTMLSelectElement[]).map((el) => el.value)).toEqual(["AVSLAG", "Godkänd", "Mat"]);
    expect(named("Avgångsdatum").value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect([...all("select")[0].querySelectorAll("option")]).toHaveLength(5);
  });

  it("last as long as the tab on the web", async () => {
    await open({ kind: "web" });
    await type(named("Tågnummer"), "421");
    await act(async () => root.unmount());
    root = createRoot(host);
    await open({ kind: "web" });
    expect(named("Tågnummer").value).toBe("421");
  });

  it("start empty when what is stored cannot be read", async () => {
    sessionStorage.setItem("sjwizard:forms", "{trasigt");
    await open({ kind: "web" });
    expect(named("Tågnummer").value).toBe("");
  });

  it("are not stored by the extension", async () => {
    await open();
    await type(named("Tågnummer"), "421");
    expect(sessionStorage.getItem("sjwizard:forms")).toBeNull();
  });
});

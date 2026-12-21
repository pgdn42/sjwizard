import { describe, expect, it } from "vitest";
import type { UserSettings } from "../types";
import { backupFileName, createBackup, planRestore, readBackup, restoreBackup, type Backup } from "./backup";
import type { ListModuleId } from "./fields";
import type { PanelTemplate, SettingsPatch, TemplateDraft } from "./ports";
import { standardSettings } from "./standard";

const template = (id: string, text: string, more: Partial<PanelTemplate> = {}): PanelTemplate => ({
  id,
  ownerId: "account-1",
  visibility: "private",
  labelSE: text,
  contentSE: `${text}!`,
  labelEN: `${text} EN`,
  contentEN: `${text} EN!`,
  ...more,
});

const settings: UserSettings = {
  ...standardSettings("extension"),
  userName: "Elin",
  theme: "sj",
  savedLayouts: { "1": [{ id: "ticket", isCollapsed: true }], "layout-mk3a": [{ id: "chat", isCollapsed: false, bodyHeight: 200 }] },
  layoutNames: { "1": "EVF", "layout-mk3a": "Chatt" },
  layoutOrder: ["layout-mk3a", "1"],
  chatTemplateOrder: ["tpl-1"],
};
const templates: Record<ListModuleId, PanelTemplate[]> = {
  chat: [
    template("tpl-1", "Hej", { triggersSE: ["hej"], triggersEN: [], completeWhole: true }),
    template("tpl-2", "Hej då", { visibility: "public", ownerId: "account-2" }),
  ],
  templates: [template("tpl-3", "Kvitto")],
};
const none = { chat: [], templates: [] };

function read(text: string): Backup {
  const result = readBackup(text);
  if (!result.ok) throw new Error(result.error);
  return result.backup;
}
const errorOf = (text: string) => {
  const result = readBackup(text);
  return result.ok ? null : result.error;
};
type File = Record<string, unknown>;
/** The good file with something in it changed. */
const tampered = (changes: File) =>
  JSON.stringify({ ...(JSON.parse(createBackup(settings, templates)) as File), ...changes });
const button = { id: "b", label: "x", icon: "", type: "copy", displayType: "text", template: "" };

describe("a backup file", () => {
  it("comes back as it went in", () => {
    const backup = read(createBackup(settings, templates));
    expect(backup).toMatchObject({
      userName: "Elin",
      theme: "sj",
      layoutNames: { "1": "EVF", "layout-mk3a": "Chatt" },
      layoutOrder: ["layout-mk3a", "1"],
      copyConfig: settings.copyConfig,
      savedLayouts: settings.savedLayouts,
    });
    expect(backup.templates.chat.map((t) => t.labelSE)).toEqual(["Hej", "Hej då"]);
    expect(backup.templates.chat[0]).toMatchObject({ triggersSE: ["hej"], triggersEN: [], completeWhole: true });
    expect(backup.templates.templates).toHaveLength(1);
  });

  it("holds nothing tied to an account", () => {
    expect(createBackup(settings, templates)).not.toMatch(/tpl-\d|account-\d|ownerId/);
  });

  it("still loads from before layouts could be added", () => {
    const backup = read(
      JSON.stringify({
        app: "sjwizard",
        version: 1,
        userName: "Elin",
        theme: "sj",
        layoutNames: { "1": "EVF", "2": "2", "3": "3" },
        savedLayouts: { "1": [{ id: "chat", isCollapsed: false }], "2": [], "3": [] },
        copyConfig: { ticket: [button] },
        templates: { chat: [], templates: [] },
      })
    );
    expect(backup.layoutNames).toEqual({ "1": "EVF", "2": "2", "3": "3" });
    expect(backup).not.toHaveProperty("layoutOrder");
    expect(planRestore(backup, { ...settings, userName: "" }, none).lines).toEqual([
      "Dina knappar byts ut mot dem i filen.",
      "Dina layouter byts ut mot dem i filen.",
      "Ditt namn ändras till Elin.",
    ]);
    // The other two were only ever copies that nobody had named.
    expect(planRestore(backup, settings, none).patch.layoutOrder).toEqual(["1"]);
  });

  it("can be made from documents older than the types", () => {
    const old = {
      copyConfig: { ticket: [{ id: "b", label: "Gammal", template: { old: "form" } }] },
      savedLayouts: { "1": [{ id: "chat", width: "300px", height: "400px" }, { id: "assistant" }] },
      activeLayoutId: "1",
    } as unknown as UserSettings;
    const oldTemplates = { chat: [{ id: "t", contentEN: "Only English" } as PanelTemplate], templates: [] };
    const backup = read(createBackup(old, oldTemplates));
    expect(backup.copyConfig.ticket?.[0]).toMatchObject({ label: "Gammal", type: "copy", template: "" });
    expect(backup.savedLayouts["1"]).toEqual([{ id: "chat", isCollapsed: false }]);
    expect(backup.templates.chat[0]).toMatchObject({ labelSE: "", contentEN: "Only English" });
  });

  it("is named after the day", () => {
    expect(backupFileName(new Date(2026, 11, 20, 23, 30))).toBe("sjwizard-2026-12-20.json");
  });
});

describe("reading a file", () => {
  it("says what is wrong with one that is not a backup", () => {
    expect(errorOf("not json")).toBe("Filen går inte att läsa.");
    expect(errorOf("")).toBe("Filen går inte att läsa.");
    for (const other of ["null", "[]", "42", '{"version":1}', '{"app":"other","version":1}']) {
      expect(errorOf(other)).toBe("Filen är ingen säkerhetskopia från SJ Wizard.");
    }
    expect(errorOf('{"app":"sjwizard","version":2}')).toBe("Filen kommer från en nyare version av SJ Wizard.");
    expect(errorOf(`"${"x".repeat(10_000_001)}"`)).toBe("Filen är för stor.");
  });

  it.each<[string, File]>([
    ["no version", { version: undefined }],
    ["a name that is a number", { userName: 7 }],
    ["buttons that are text", { copyConfig: "x" }],
    ["a button without a text", { copyConfig: { ticket: [{ ...button, template: undefined }] } }],
    ["a button of another type", { copyConfig: { ticket: [{ ...button, type: "run" }] } }],
    ["templates that are an object", { templates: { chat: {} } }],
    ["a template with a number for a text", { templates: { chat: [{ labelSE: "", contentSE: 1, labelEN: "", contentEN: "" }] } }],
    ["a layout with a huge height", { savedLayouts: { "1": [{ id: "chat", bodyHeight: 1e9 }] } }],
    ["an order that is not a list", { layoutOrder: "1" }],
    ["a far too long name", { userName: "x".repeat(5000) }],
    ["far too many templates", { templates: { chat: Array.from({ length: 5001 }, () => ({})) } }],
  ])("refuses %s", (_, changes) => {
    expect(errorOf(tampered(changes))).toBe("Filen är skadad och går inte att läsa in.");
  });

  it.each(["javascript:alert(1)", " JavaScript:alert(1)", "java\nscript:alert(1)", "data:text/html,x"])(
    "refuses a link that runs code: %j",
    (link) => {
      const withLink = (text: string) =>
        tampered({ copyConfig: { ticket: [{ ...button, type: "link", template: text }] } });
      expect(errorOf(withLink(link))).toMatch(/skadad/);
      expect(errorOf(withLink("https://exempel.se/@Tågnummer"))).toBeNull();
    }
  );

  it("drops what it does not know", () => {
    const text = tampered({
      surprise: { big: true },
      theme: "neon",
      layoutNames: { "1": "EVF", "a b": "Nio" },
      layoutOrder: ["1", "<b>"],
      copyConfig: { assistant: [], notes: [{ ...button, run: "x" }] },
    }).replace('"surprise"', '"__proto__"');
    const backup = read(text);
    expect(Object.keys(backup).sort()).toEqual(
      ["copyConfig", "layoutNames", "layoutOrder", "ownChatOrder", "savedLayouts", "templates", "theme", "userName"].sort()
    );
    expect(backup.theme).toBeNull();
    expect(backup.layoutNames).toEqual({ "1": "EVF" });
    expect(backup.layoutOrder).toEqual(["1"]);
    expect(Object.keys(backup.copyConfig)).toEqual(["notes"]);
    expect(backup.copyConfig.notes?.[0]).not.toHaveProperty("run");
    expect(({} as { big?: boolean }).big).toBeUndefined();
  });
});

describe("loading a backup", () => {
  const backup = read(createBackup(settings, templates));
  const fresh = standardSettings("web");

  it("says what will happen", () => {
    expect(planRestore(backup, fresh, none).lines).toEqual([
      "3 mallar läggs till.",
      "Dina knappar byts ut mot dem i filen.",
      "Dina layouter byts ut mot dem i filen.",
      "Chattmallarna får samma ordning som i filen.",
      "Ditt namn ändras till Elin.",
      "Temat ändras till SJ.",
    ]);
    expect(planRestore(backup, settings, { ...templates, templates: [] }).lines).toEqual(["1 mall läggs till."]);
  });

  it("changes only what differs, and empties a list the file does not have", () => {
    const own = { id: "x", label: "Egen", icon: "", type: "copy", displayType: "text", template: "x" } as const;
    const current = { ...settings, theme: "dark", copyConfig: { ...settings.copyConfig, ersattning_sub: [own] } };
    expect(planRestore(backup, current, templates).patch).toEqual({
      theme: "sj",
      copyConfig: { ersattning_sub: [] },
    });
  });

  it("leaves buttons and name alone when the file has none", () => {
    const empty: Backup = { ...backup, copyConfig: { ticket: [] }, userName: " " };
    expect(planRestore(empty, settings, templates)).toEqual({ patch: {}, templates: none, lines: [] });
  });

  it("adds only the templates that are missing, as the user's own and private", async () => {
    const added: [ListModuleId, TemplateDraft][] = [];
    const backend = {
      addTemplate: async (kind: ListModuleId, t: TemplateDraft) => {
        added.push([kind, t]);
        return "new";
      },
    };
    const have = { chat: [template("other-id", "Hej", { ownerId: "somebody" })], templates: [] };
    const kvitton = backup.templates.templates;
    const twice: Backup = { ...backup, templates: { ...backup.templates, templates: [...kvitton, ...kvitton] } };
    const patches: SettingsPatch[] = [];
    await restoreBackup(planRestore(twice, fresh, have), "me", backend, (p) => patches.push(p));
    expect(added.map(([kind, t]) => [kind, t.labelSE, t.ownerId, t.visibility])).toEqual([
      ["chat", "Hej då", "me", "private"],
      ["templates", "Kvitto", "me", "private"],
    ]);
    expect(patches).toHaveLength(1);
    expect(patches[0]).toMatchObject({ userName: "Elin", theme: "sj" });
  });

  it("brings the layouts back, and keeps modules that only another version knows", () => {
    const now: UserSettings = {
      ...settings,
      savedLayouts: { "1": [{ id: "notes" }, { id: "assistant" }], own: [{ id: "chat" }] },
      layoutNames: { "1": "Standard", own: "Egen" },
      layoutOrder: ["1", "own"],
      activeLayoutId: "own",
    };
    expect(planRestore(backup, now, templates).patch).toEqual({
      savedLayouts: {
        "1": [{ id: "ticket", isCollapsed: true }, { id: "assistant" }],
        "layout-mk3a": [{ id: "chat", isCollapsed: false, bodyHeight: 200 }],
      },
      layoutNames: { "1": "EVF", "layout-mk3a": "Chatt" },
      layoutOrder: ["layout-mk3a", "1"],
      // The one in use is not in the file.
      activeLayoutId: "layout-mk3a",
    });
    expect(planRestore(backup, settings, templates).lines).toEqual([]);
    expect(planRestore({ ...backup, savedLayouts: {} }, now, templates).lines).toEqual([]);
  });

  it("puts the chat templates in the file's order, with the ones it does not have last", async () => {
    let made = 0;
    const backend = { addTemplate: async () => `new-${++made}` };
    const own = template("own", "Alfa");
    const here = template("here", "Hej då");
    const patches: SettingsPatch[] = [];
    const plan = planRestore(backup, settings, { ...templates, chat: [own, here] });
    expect(plan.lines).toEqual(["1 mall läggs till.", "Chattmallarna får samma ordning som i filen."]);
    await restoreBackup(plan, "me", backend, (p) => patches.push(p));
    expect(patches).toEqual([{ chatTemplateOrder: ["new-1", "here", "own"] }]);
  });

  it("leaves the order alone when the file has only the alphabetical one", () => {
    const plain = read(createBackup({ ...settings, chatTemplateOrder: undefined }, templates));
    const turned = { ...templates, chat: [...templates.chat].reverse() };
    expect(planRestore(plain, settings, turned).lines).toEqual([]);
    expect(planRestore(backup, settings, turned).chatOrder).toEqual(["tpl-1", "tpl-2"]);
  });

  it("replaces nothing when a template could not be added", async () => {
    const backend = { addTemplate: () => Promise.reject(new Error("offline")) };
    const patches: SettingsPatch[] = [];
    const plan = planRestore(backup, fresh, none);
    await expect(restoreBackup(plan, "me", backend, (p) => patches.push(p))).rejects.toThrow("offline");
    expect(patches).toEqual([]);
  });
});

// What the panel needs from the outside, and what its parts promise each other.
//
// The extension and the web page are the same panel with different answers
// here: Firestore or the browser's own storage, Siebel and CXone or neither.
// Nothing under src/panel may import Firebase or touch `chrome` except
// src/panel/extension/*, or it would end up in the web page.

import type { ComponentType } from "react";
import type { CopyConfig, CustomButton, FormData, UserSettings } from "../types";
import type { FillContext } from "./engine";
import type { FormModuleId, ListModuleId } from "./fields";

export interface Session {
  uid: string;
  email: string | null;
}

/** One chat template or one template; the two collections share this shape. */
export interface PanelTemplate {
  id: string;
  ownerId: string;
  visibility: "private" | "public";
  labelSE: string;
  contentSE: string;
  labelEN: string;
  contentEN: string;
  /** Chat templates only: the autocomplete's codes and Tab behaviour. */
  triggersSE?: string[];
  triggersEN?: string[];
  completeWhole?: boolean;
}
export type TemplateDraft = Omit<PanelTemplate, "id">;

type Stop = () => void;

export interface Backend {
  /** Calls back once the session is known, with null when signed out. */
  watchSession(onSession: (session: Session | null) => void): Stop;
  signOut?(): Promise<void>;
  /**
   * The sign-in form, opened from the reminder and from Settings. Nobody is
   * ever stopped by it: the extension always has a session. Absent on the web.
   */
  SignIn?: ComponentType<SignInProps>;
  /** Extension only: where things are kept is up to the user. */
  storage?: StorageChoice;

  /** `onSettings(null)` means there are none yet, for certain. */
  watchSettings(
    uid: string,
    onSettings: (settings: Partial<UserSettings> | null) => void,
    onError: (error: Error) => void
  ): Stop;
  createSettings(uid: string, settings: UserSettings): Promise<void>;
  /** Merges: maps key by key, arrays and plain values replaced. */
  saveSettings(uid: string, patch: Partial<UserSettings>): Promise<void>;

  watchTemplates(kind: ListModuleId, uid: string, onTemplates: (templates: PanelTemplate[]) => void): Stop;
  /** Resolves to the new id. */
  addTemplate(kind: ListModuleId, template: TemplateDraft): Promise<string>;
  updateTemplate(kind: ListModuleId, id: string, template: TemplateDraft): Promise<void>;
  removeTemplate(kind: ListModuleId, id: string): Promise<void>;
}

export interface SignInProps {
  /** Opens on making a new account rather than on signing in to one. */
  isNew?: boolean;
  onDone(): void;
  onCancel(): void;
}

export type StorageMode = "browser" | "account";

export interface StorageState {
  mode: StorageMode;
  /** The account in use, also while signed out of it. */
  email: string | null;
  signedIn: boolean;
  /** Changes made here that the account does not have yet. */
  waiting: number;
}

/**
 * The browser always holds a full copy of what the panel shows. In account mode
 * the account is kept in step with that copy; signed out or offline the panel
 * carries on from the copy, and what changed is sent once it can be.
 */
export interface StorageChoice {
  watch(onState: (state: StorageState) => void): Stop;
  /** Nothing is deleted. Choosing the account needs a signed-in user. */
  choose(mode: StorageMode): Promise<void>;
}

export interface Toggle {
  get(): Promise<boolean>;
  set(on: boolean): Promise<void>;
}

/** Everything optional is simply not shown where it is missing. */
export interface Platform {
  kind: "extension" | "web";
  openLink(url: string): void;
  openMap?(): void;
  openHistory?(): void;
  /** Types the text into the CXone chat. False when there is no chat to type into. */
  insertIntoChat?(text: string): Promise<boolean>;
  /** Reads cases from Siebel while on, and hands back the changed forms. */
  siebel?: {
    setEnabled(on: boolean): void;
    listen(onForms: (update: (forms: FormData) => FormData) => void): Stop;
  };
  autocomplete?: Toggle;
  /** Gives the chat autocomplete its templates, already filled in, in panel order. */
  mirrorChatTemplates?(templates: PanelTemplate[]): void;
  /** Web only: reopens the page as a tall slim window to keep beside the other one. */
  openSlimWindow?(): void;
  /** Where the extension can be downloaded, shown on the web page. */
  extensionUrl?: string;
  version?: string;
}

// --- between the panel's parts ---------------------------------------------------

/** A button and where it is stored: copyConfig[list][index]. */
export interface ButtonRef {
  list: string;
  index: number;
  button: CustomButton;
}

export type EditTarget =
  | { type: "button"; module: FormModuleId; ref: ButtonRef | null }
  | { type: "template"; kind: ListModuleId; template: PanelTemplate | null };

export interface EditorProps {
  target: EditTarget;
  ctx: FillContext;
  platform: Platform;
  /**
   * Gives the editor the fields clicked in the forms. The panel calls the
   * handler with a field's name, without the @.
   */
  onFieldPicked(handler: (fieldName: string) => void): Stop;
  /** Names of the fields that can be clicked in the forms right now. */
  onScreen?: ReadonlySet<string>;
  /**
   * Run the editor's part of the guide: the name, the result, the forms. The
   * panel runs the steps before and after (GUIDE_STEPS).
   */
  guide: boolean;
  /** `finished` is false when it was skipped. */
  onGuideDone(finished: boolean): void;
  /** Reject to keep the editor open; it says that the save failed. */
  onSaveButton(button: CustomButton): Promise<void>;
  onSaveTemplate(template: TemplateDraft): Promise<void>;
  /** Absent for something new. */
  onDelete?(): Promise<void>;
  onClose(): void;
}

/**
 * The whole guide, in order. `target` is the `data-guide` of what it points at.
 * The first and the last are the panel's, the others the editor's.
 */
export const GUIDE_STEPS = [
  { target: "edit-template", text: "Klicka på pennan för att ändra en mall." },
  { target: "name", text: "@Namn blir ditt namn när du använder mallen." },
  { target: "result", text: "Här ser du hur texten blir." },
  { target: "forms", text: "Klicka på ett fält så läggs det in i texten." },
  { target: "edit-buttons", text: "Här lägger du till egna knappar." },
] as const;

export interface Layout {
  id: string;
  name: string;
}

export interface SettingsProps {
  /** Beside the panel in a wide window, with nothing to close. Otherwise a page over it. */
  embedded: boolean;
  layouts: Layout[];
  onRenameLayout(id: string, name: string): void;
  /** Absent for the last one left. Undone from the panel's message line. */
  onRemoveLayout?(id: string): void;
  settings: UserSettings;
  session: Session;
  platform: Platform;
  backend: Backend;
  /** For the backup file. */
  templates: Record<ListModuleId, PanelTemplate[]>;
  onChange(patch: SettingsPatch): void;
  onReplayGuide(): void;
  /** Opens the sign-in form. */
  onSignIn(): void;
  onClose(): void;
}
export type SettingsPatch = Partial<
  Pick<
    UserSettings,
    | "theme"
    | "userName"
    | "welcomed"
    | "guideSeen"
    | "savedLayouts"
    | "layoutNames"
    | "layoutOrder"
    | "activeLayoutId"
    | "chatTemplateOrder"
  > & { copyConfig: CopyConfig }
>;

export interface WelcomeProps {
  platform: Platform;
  theme: string;
  onTheme(theme: string): void;
  /**
   * Opens the sign-in form. Absent where there are no accounts, and for somebody
   * who is signed in already. A new account goes on with the name.
   */
  onSignIn?(start: { isNew: boolean; userName: string }): void;
  /** Called once, with the name as typed (possibly empty). */
  onDone(result: { userName: string; slimWindow: boolean }): void;
}

export const THEMES = [
  { id: "original", label: "Orange mörk" },
  { id: "dark", label: "Blå mörk" },
  { id: "light", label: "Ljus" },
  { id: "sj", label: "SJ" },
  { id: "sj-dark", label: "SJ mörk" },
] as const;
export type ThemeId = (typeof THEMES)[number]["id"];
export const DEFAULT_THEME: ThemeId = "original";

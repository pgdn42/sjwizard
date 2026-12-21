// Which custom buttons a module has, where they show, and what a link opens.

import type { CopyConfig, CustomButton } from "../types";
import type { Part } from "./engine";
import type { ModuleId } from "./fields";
import type { IconName } from "./icons";
import type { ButtonRef } from "./ports";

const SUB_LIST = "_sub";

/**
 * A module's buttons with where each one is stored. Underärenden used to have a
 * list of their own; it is still read, and its buttons are saved back to it.
 */
export function buttonsOf(config: CopyConfig, module: ModuleId): ButtonRef[] {
  return [module, module + SUB_LIST].flatMap((list) =>
    (config[list] ?? []).map((button, index) => ({ list, index, button }))
  );
}

export function showsOn({ list, button }: ButtonRef, row: "main" | "sub"): boolean {
  const fromSubList = list.endsWith(SUB_LIST);
  return row === "main" ? button.showMain ?? !fromSubList : button.showSub ?? fromSubList;
}

/** Where a button is now: another window may have changed the list since `ref` was made. */
export function positionOf(ref: ButtonRef, buttons: CustomButton[]): number {
  if (buttons[ref.index]?.id === ref.button.id) return ref.index;
  return buttons.findIndex((b) => b.id === ref.button.id);
}

const ICONS: Record<string, IconName> = { CopyIcon: "copy", CopyCheckIcon: "check", CopyCrossIcon: "cross" };
export const iconOf = (button: CustomButton): IconName =>
  button.type === "link" ? "link" : ICONS[button.icon] ?? "copy";

/** Beside a name the icon only says what a press does. The variants tell nameless ones apart. */
export const plainIconOf = (button: CustomButton): IconName => (button.type === "link" ? "link" : "copy");

/** The address has come past its host, so that what follows is a part of it and not the address itself. */
const PAST_HOST = /^\s*(?:[a-z][a-z\d+.-]*:\/\/)?(?![a-z][a-z\d+.-]*:\/\/)[^/?#\s]+[/?#]/i;

/**
 * A filled link as an address. A value with & or # in it would otherwise end the
 * part it stands in; one that is the address itself, or the start of it, stays.
 */
export const addressOf = (lines: Part[][]): string =>
  lines
    .map((parts) =>
      parts.reduce((line, { kind, text }) => {
        if (kind === "gap") return line;
        return line + (kind === "value" && PAST_HOST.test(line) ? encodeURIComponent(text) : text);
      }, "")
    )
    .join("\n");

/** What to open for a filled link, or null when it is not a web address. */
export function linkFrom(text: string): string | null {
  // A line with an underärende's fields comes once per underärende; one click opens one page.
  const line = text
    .split("\n")
    .map((l) => l.trim())
    .find(Boolean);
  if (!line) return null;
  // "example.se:8080" has a port, not a scheme.
  const scheme = line.match(/^([a-z][a-z\d+.-]*):(?!\d)/i)?.[1].toLowerCase();
  if (scheme && scheme !== "http" && scheme !== "https") return null;
  const url = scheme ? line : `https://${line}`;
  try {
    new URL(url);
    return url;
  } catch {
    return null;
  }
}

/** Firestore refuses a value that is undefined, and an absent one means the same here. */
export const withoutUndefined = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;

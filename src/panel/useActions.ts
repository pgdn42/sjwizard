// Pressing a button or a template, and telling how that went: the line at the
// bottom, the empty cells that are pointed out, and the flash of what worked.

import { useEffect, useState } from "react";
import type { CustomButton } from "../types";
import type { ChatLang } from "../utils/chatTemplateSort";
import { addressOf, linkFrom } from "./buttons";
import { copyText } from "./dom";
import { fill, type FillContext, type Filled } from "./engine";
import { fieldNamed } from "./fields";
import type { PanelTemplate, Platform } from "./ports";

export interface Note {
  text: string;
  bad?: boolean;
  action?: { label: string; run: () => void };
}

/** What a press did, with the text it was about. Two lines of that are shown. */
export interface Done {
  text: string;
  detail: string;
  /** Something was missing from it, which a note below says: they go away together. */
  incomplete?: boolean;
}

const DONE_MS = 3000;
const NOTE_MS = 6000;
/** Ångra is all there is instead of "are you sure?", so it stays a little longer. */
const ACTION_MS = 10_000;
const FLASH_MS = 1400;

/** A log keeps its lines; the paragraphs of a letter run together, or "Hej!" would be half of it. */
const inShort = (text: string) => text.trim().replace(/\s*\n\s*\n\s*/g, " ");

const NO_MARKS: ReadonlySet<string> = new Set();

export const buttonKey = (button: CustomButton, subId?: string) => `${button.id}/${subId ?? ""}`;
export const templateKey = (id: string, lang: ChatLang) => `${id}/${lang}`;

/** Clears a piece of state a while after it was last set. */
function useExpiry(value: object | null, ms: number, clear: (value: null) => void) {
  useEffect(() => {
    if (!value) return;
    const timer = setTimeout(() => clear(null), ms);
    return () => clearTimeout(timer);
  }, [value, ms, clear]);
}

export function useActions(ctx: FillContext, platform: Platform, openSettings: () => void) {
  const [note, setNote] = useState<Note | null>(null);
  // Apart from the note, so that the next copy does not take an Ångra away.
  const [done, setDone] = useState<Done | null>(null);
  const [marked, setMarked] = useState<{ cells: ReadonlySet<string> } | null>(null);
  const [flashed, setFlashed] = useState<{ key: string } | null>(null);

  useExpiry(note, note?.action ? ACTION_MS : NOTE_MS, setNote);
  useExpiry(done, done?.incomplete ? NOTE_MS : DONE_MS, setDone);
  useExpiry(marked, NOTE_MS, setMarked);
  useExpiry(flashed, FLASH_MS, setFlashed);

  const fail = (text: string) => {
    setDone(null);
    setNote({ text, bad: true });
  };

  const worked = (key: string, text: string, filled: Filled) => {
    setFlashed({ key });
    setMarked(null);
    setDone({ text, detail: inShort(filled.text), incomplete: filled.gaps.length > 0 });
    setNote((prev) => (prev?.bad ? null : prev));
  };

  const pointOut = (what: string, { gaps, gapCells }: Filled) => {
    const noName = gaps.includes("Namn");
    // What the cells are called, which is what the user has to look for.
    const cells = new Set(gaps.filter((g) => g !== "Namn").map((g) => fieldNamed(g)?.label ?? g));
    const names = [...(noName ? ["ditt namn"] : []), ...cells];
    setMarked({ cells: new Set(gapCells) });
    setNote({
      text: `${what} ${names.join(", ")}`,
      bad: true,
      action: noName ? { label: "Inställningar", run: openSettings } : undefined,
    });
  };

  /** Nothing is done until what is missing has been filled in. */
  const holdBack = (filled: Filled) => {
    setDone(null);
    pointOut("Fyll i", filled);
  };

  const openLink = (key: string, filled: Filled) => {
    if (filled.gaps.length > 0) return holdBack(filled);
    const url = linkFrom(addressOf(filled.lines));
    if (!url) return fail("Knappens länk är ingen webbadress");
    platform.openLink(url);
    worked(key, "Öppnat", filled);
  };

  const copy = async (key: string, filled: Filled) => {
    // Nothing but empty fields: copying it would only empty the clipboard.
    if (!filled.text.trim()) {
      return filled.gaps.length > 0 ? holdBack(filled) : fail("Det finns inget att kopiera");
    }
    if (!(await copyText(filled.text))) return fail("Det gick inte att kopiera");
    worked(key, "Kopierat", filled);
    if (filled.gaps.length > 0) pointOut("Saknas:", filled);
  };

  return {
    note,
    done,
    /** Says what was done, with a way back. */
    say: (text: string, undo: () => void) =>
      setNote({
        text,
        action: {
          label: "Ångra",
          run: () => {
            setNote(null);
            undo();
          },
        },
      }),
    fail,
    marks: marked?.cells ?? NO_MARKS,
    clearMarks: () => setMarked(null),
    flashed: flashed?.key ?? null,

    press: (button: CustomButton, sub?: FillContext["sub"]) => {
      const filled = fill(button.template ?? "", { ...ctx, sub });
      const key = buttonKey(button, sub?.id);
      // Opened before anything is awaited, or the browser takes it for a pop-up.
      if (button.type === "link") openLink(key, filled);
      else void copy(key, filled);
    },

    /** Unlike a button, a template with an empty field is held back: it goes to a customer. */
    send: async (template: PanelTemplate, lang: ChatLang, insert: boolean) => {
      const filled = fill((lang === "SE" ? template.contentSE : template.contentEN) ?? "", ctx);
      if (filled.gaps.length > 0) return holdBack(filled);
      const key = templateKey(template.id, lang);
      if (!insert || !platform.insertIntoChat) return copy(key, filled);

      const copied = copyText(filled.text);
      const inserted = await platform.insertIntoChat(filled.text).catch(() => false);
      if (inserted) return worked(key, "Infogat i chatten", filled);
      fail((await copied) ? "Ingen chatt är öppen. Texten är kopierad i stället." : "Ingen chatt är öppen");
    },
  };
}

export type Actions = ReturnType<typeof useActions>;

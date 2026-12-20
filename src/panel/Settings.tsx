// The settings: beside the panel in a wide window, otherwise a page over it.
// Everything is saved as it is changed, so there is nothing to confirm.

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  UNREADABLE,
  TOO_BIG,
  backupFileName,
  createBackup,
  isTooBig,
  planRestore,
  readBackup,
  restoreBackup,
  type Backup,
} from "./backup";
import { emptyForms } from "./demoForms";
import { cx } from "./dom";
import { Icon } from "./icons";
import {
  DEFAULT_THEME,
  THEMES,
  type Backend,
  type Layout,
  type SettingsProps,
  type StorageChoice,
  type StorageMode,
  type StorageState,
} from "./ports";
import { FilledText, SlimButton, ThemePicker } from "./setupParts";
import { GREETING } from "./standard";
import { useDraft } from "./useDraft";
import "./settings.css";

interface SectionProps {
  title: string;
  labelFor?: string;
  className?: string;
  children: ReactNode;
}

function Section({ title, labelFor, className, children }: SectionProps) {
  return (
    <section className={cx("t-section", className)} aria-label={title}>
      <h2>{labelFor ? <label htmlFor={labelFor}>{title}</label> : title}</h2>
      <div className="t-section-body">{children}</div>
    </section>
  );
}

/** A section that is one thing to press: what it does, and the button beside it. */
function ActionSection({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <Section title={title}>
      <div className="t-action">
        <p className="t-text">{text}</p>
        {children}
      </div>
    </Section>
  );
}

function NameSection({ settings, onChange }: Pick<SettingsProps, "settings" | "onChange">) {
  const name = useDraft(settings.userName ?? "", (userName) => onChange({ userName }));
  const id = useId();
  return (
    <Section title="Ditt namn" labelFor={id} className="t-name">
      <input
        id={id}
        className="t-input t-input-name"
        value={name.value}
        maxLength={60}
        autoComplete="given-name"
        spellCheck={false}
        onChange={(e) => name.change(e.target.value)}
        onBlur={name.leave}
      />
      <p className="t-sample">
        <FilledText text={GREETING.contentSE} ctx={{ forms: emptyForms(), userName: name.value }} />
      </p>
    </Section>
  );
}

function LayoutRow({ layout, index, onRename, onRemove }: {
  layout: Layout;
  index: number;
  onRename(name: string): void;
  onRemove?(): void;
}) {
  // Emptied and left, it gets its name back: a layout is found by its name.
  const name = useDraft(layout.name, (value) => value && onRename(value));
  return (
    <li className="t-layout">
      <input
        className="t-input"
        aria-label={`Layout ${index + 1}`}
        value={name.value}
        maxLength={30}
        autoComplete="off"
        onChange={(e) => name.change(e.target.value)}
        onBlur={name.leave}
      />
      {onRemove && (
        <button
          type="button"
          className="t-remove"
          aria-label={`Ta bort ${layout.name}`}
          title={`Ta bort ${layout.name}`}
          onClick={onRemove}
        >
          <Icon name="close" />
        </button>
      )}
    </li>
  );
}

function download(fileName: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  // The browser has to get hold of the file before the address goes away.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function BackupSection({
  platform,
  settings,
  session,
  backend,
  templates,
  onChange,
}: Pick<SettingsProps, "platform" | "settings" | "session" | "backend" | "templates" | "onChange">) {
  /** A file that has been read, and what loading it would do. */
  const [opened, setOpened] = useState<{ backup: Backup; lines: string[] } | null>(null);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const question = useRef<HTMLDivElement>(null);

  // The buttons that had the focus are gone once the question is asked.
  useEffect(() => {
    if (opened) question.current?.focus();
  }, [opened]);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setNote(null);
    if (isTooBig(file.size)) return setNote({ text: TOO_BIG, bad: true });
    const result = await file.text().then(readBackup, () => ({ ok: false as const, error: UNREADABLE }));
    if (!result.ok) return setNote({ text: result.error, bad: true });
    const { lines } = planRestore(result.backup, settings, templates);
    if (lines.length === 0) return setNote({ text: "Du har redan allt som finns i filen." });
    setOpened({ backup: result.backup, lines });
  };

  const restore = async () => {
    if (!opened || busy) return;
    setBusy(true);
    try {
      await restoreBackup(planRestore(opened.backup, settings, templates), session.uid, backend, onChange);
      setNote({ text: "Filen är inläst." });
    } catch (error) {
      console.error("SJ Wizard: could not load the backup.", error);
      setNote({ text: "Några mallar kom inte med. Läs in filen igen.", bad: true });
    }
    setOpened(null);
    setBusy(false);
  };

  return (
    <Section title="Säkerhetskopia">
      {opened ? (
        <div className="t-question" role="group" aria-label="Läs in säkerhetskopian" tabIndex={-1} ref={question}>
          <ul>
            {opened.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <div className="t-row t-row-end">
            <button type="button" className="t-plain" disabled={busy} onClick={() => setOpened(null)}>
              Avbryt
            </button>
            <button type="button" className="t-main" disabled={busy} onClick={() => void restore()}>
              Läs in
            </button>
          </div>
        </div>
      ) : (
        <>
          <p className="t-text">
            {/* In the extension the account has a copy too. */}
            {platform.kind === "web"
              ? "Spara dina knappar och mallar i en fil, så att de inte försvinner om du rensar kakorna."
              : "Spara dina knappar och mallar i en fil."}
          </p>
          <div className="t-row">
            <button
              type="button"
              className="t-button"
              onClick={() => {
                setNote(null);
                download(backupFileName(), createBackup(settings, templates));
              }}
            >
              Spara till fil
            </button>
            <button type="button" className="t-button" onClick={() => picker.current?.click()}>
              Läs in från fil
            </button>
          </div>
        </>
      )}
      <input
        ref={picker}
        type="file"
        accept=".json,application/json"
        aria-label="Säkerhetskopia"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Cleared, or choosing the same file again would not count as a change.
          e.target.value = "";
          void pick(file);
        }}
      />
      <p className="t-status" role="status" data-bad={note?.bad || undefined}>
        {note?.text}
      </p>
    </Section>
  );
}

function useSignOut(backend: Backend) {
  const [failed, setFailed] = useState(false);
  const signOut = backend.signOut && (() => {
    setFailed(false);
    backend.signOut?.().catch((error) => {
      console.error("SJ Wizard: could not sign out.", error);
      setFailed(true);
    });
  });
  return { signOut, error: failed ? "Det gick inte att logga ut. Försök igen." : "" };
}

const STORAGE_MODES: { mode: StorageMode; label: string; text: string }[] = [
  { mode: "account", label: "På ditt konto", text: "Allt finns med när du loggar in på en annan dator." },
  { mode: "browser", label: "Bara i den här webbläsaren", text: "Du behöver inget konto." },
];

function StorageSection({
  storage,
  backend,
  onSignIn,
}: { storage: StorageChoice } & Pick<SettingsProps, "backend" | "onSignIn">) {
  const [state, setState] = useState<StorageState | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const { signOut, error } = useSignOut(backend);
  useEffect(() => storage.watch(setState), [storage]);

  const choose = async (mode: StorageMode) => {
    if (!state || busy) return;
    setFailed(false);
    if (mode === "account" && !state.signedIn) return onSignIn();
    if (mode === state.mode) return;
    setBusy(true);
    try {
      await storage.choose(mode);
    } catch (reason) {
      console.error("SJ Wizard: could not change where things are stored.", reason);
      setFailed(true);
    }
    setBusy(false);
  };

  return (
    <Section title="Lagring">
      <div className="t-choices">
        {STORAGE_MODES.map(({ mode, label, text }) => (
          <div className="t-choice" data-on={state?.mode === mode || undefined} key={mode}>
            <button
              type="button"
              aria-pressed={state?.mode === mode}
              disabled={!state || busy}
              onClick={() => void choose(mode)}
            >
              <span className="t-dot" aria-hidden="true" />
              <span>
                <strong>{label}</strong>
                <small>{text}</small>
              </span>
            </button>
            {mode === "account" && state && (state.email || state.signedIn) && (
              <div className="t-account">
                <span className="t-email">{state.email}</span>
                {!state.signedIn && <span className="t-out">Utloggad</span>}
                {state.signedIn && signOut && (
                  <button type="button" className="t-plain" onClick={signOut}>
                    Logga ut
                  </button>
                )}
                {!state.signedIn && (
                  <button type="button" className="t-button" onClick={onSignIn}>
                    Logga in
                  </button>
                )}
              </div>
            )}
            {mode === "account" && state && state.waiting > 0 && (
              <p className="t-waiting">
                {state.waiting} {state.waiting === 1 ? "ändring är inte sparad" : "ändringar är inte sparade"} på kontot än
              </p>
            )}
          </div>
        ))}
      </div>
      <p className="t-status" role="status" data-bad>
        {failed ? "Det gick inte att byta. Försök igen." : error}
      </p>
    </Section>
  );
}

function AccountSection({ email, backend }: { email: string | null; backend: Backend }) {
  const { signOut, error } = useSignOut(backend);
  return (
    <ActionSection title="Konto" text={error || (email ?? "")}>
      <button type="button" className="t-button" onClick={signOut}>
        Logga ut
      </button>
    </ActionSection>
  );
}

const FOCUSABLE = ":is(button, input, a[href]):not(:disabled, [hidden])";

/** Tab stays on the page: what it covers is still there underneath. */
function keepFocus(e: KeyboardEvent<HTMLElement>) {
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)];
  const [first, last] = [all[0], all[all.length - 1]];
  const from = document.activeElement;
  if (e.shiftKey ? from !== first : from !== last) return;
  e.preventDefault();
  (e.shiftKey ? last : first)?.focus();
}

const GITHUB_MARK =
  "M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z";

function Footer({ platform }: Pick<SettingsProps, "platform">) {
  if (!platform.version && !platform.extensionUrl) return null;
  return (
    <footer className="t-footer">
      {platform.version && <span>Version {platform.version}</span>}
      {platform.extensionUrl && (
        <a
          href={platform.extensionUrl}
          target="_blank"
          rel="noreferrer"
          aria-label="Hämta tillägget på GitHub"
          title="Hämta tillägget på GitHub"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d={GITHUB_MARK} />
          </svg>
        </a>
      )}
    </footer>
  );
}

function Contents(props: SettingsProps) {
  const { settings, session, platform, backend, templates, layouts, onChange, onSignIn } = props;
  const { onRenameLayout, onRemoveLayout } = props;
  const theme = knownTheme(settings.theme);
  return (
    <div className="t-contents">
      <div className="t-group">
        <NameSection settings={settings} onChange={onChange} />
      </div>
      <div className="t-group">
        <Section title="Tema" className="t-theme-section">
          <ThemePicker
            titled={false}
            value={theme}
            onPick={(id) => id !== settings.theme && onChange({ theme: id })}
          />
        </Section>
        <Section title="Layouter">
          <ul className="t-layouts">
            {layouts.map((layout, index) => (
              <LayoutRow
                key={layout.id}
                layout={layout}
                index={index}
                onRename={(name) => onRenameLayout(layout.id, name)}
                onRemove={onRemoveLayout && (() => onRemoveLayout(layout.id))}
              />
            ))}
          </ul>
        </Section>
      </div>
      <div className="t-group">
        <ActionSection title="Guide" text="Visar hur du gör egna mallar och knappar.">
          <button type="button" className="t-button" onClick={props.onReplayGuide}>
            Starta guiden
          </button>
        </ActionSection>
        {backend.storage && <StorageSection storage={backend.storage} backend={backend} onSignIn={onSignIn} />}
        {!backend.storage && backend.signOut && <AccountSection email={session.email} backend={backend} />}
        <BackupSection
          platform={platform}
          settings={settings}
          session={session}
          backend={backend}
          templates={templates}
          onChange={onChange}
        />
      </div>
      {platform.openSlimWindow && <SlimButton onClick={() => platform.openSlimWindow?.()} />}
      <Footer platform={platform} />
    </div>
  );
}

const knownTheme = (theme: string | undefined) => THEMES.find((t) => t.id === theme)?.id ?? DEFAULT_THEME;

/** A page over the panel, with the focus kept on it until it is closed. */
function Over({ onClose, theme, children }: { onClose(): void; theme: string; children: ReactNode }) {
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement;
    back.current?.focus();
    return () => {
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);

  return (
    <div
      className="t-page is-over"
      data-theme={theme}
      role="dialog"
      aria-modal="true"
      aria-label="Inställningar"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        } else if (e.key === "Tab") keepFocus(e);
      }}
    >
      <header className="t-top">
        <button type="button" ref={back} className="t-back" onClick={onClose}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M14.5 5l-7 7 7 7" />
          </svg>
          Tillbaka
        </button>
        <h1>Inställningar</h1>
      </header>
      {children}
    </div>
  );
}

export function Settings(props: SettingsProps) {
  const theme = knownTheme(props.settings.theme);
  if (!props.embedded) {
    return (
      <Over theme={theme} onClose={props.onClose}>
        <Contents {...props} />
      </Over>
    );
  }
  return (
    <div className="t-page" data-theme={theme} role="region" aria-label="Inställningar">
      <h1 className="t-heading">Inställningar</h1>
      <Contents {...props} />
    </div>
  );
}

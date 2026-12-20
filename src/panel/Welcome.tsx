// The first visit: a page of its own, not a dialog. What the tool does is shown
// with its own parts, filled in by the real engine: the standard templates, the
// standard log button and a link.

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { demoForms, emptyForms } from "./demoForms";
import { copyText } from "./dom";
import { fill, type FillContext } from "./engine";
import { CELLS, DECISIONS, MODULE_TITLES, fieldNamed, type Cell } from "./fields";
import { Icon } from "./icons";
import { DEFAULT_THEME, THEMES, type Platform, type WelcomeProps } from "./ports";
import { FilledText, SlimButton, ThemePicker } from "./setupParts";
import { GOODBYE, GREETING, standardSettings } from "./standard";
import { useTypedNames } from "./typedNames";
import "./welcome.css";

type DemoCell = "caseNumber" | "decision" | "trainNumber" | "departureDate";
const DEMO_CELLS: string[] = ["caseNumber", "decision", "trainNumber", "departureDate"] satisfies DemoCell[];
const demoCells = CELLS.ersattning.filter((c): c is Cell & { key: DemoCell } => DEMO_CELLS.includes(c.key));

/** The text of a button every new user gets, so that the demonstration cannot show another. */
const buttonText = (kind: Platform["kind"], label: string) =>
  standardSettings(kind).copyConfig.ersattning?.find((b) => b.label === label)?.template ?? "";

function NameDemo({ name, running }: { name: string; running: boolean }) {
  const ctx: FillContext = { forms: emptyForms(), userName: name };
  return (
    <figure className="w-demo">
      <figcaption className="w-caption">Mallar med ditt namn</figcaption>
      {/* Half a name is nothing to read out loud. */}
      <div className="w-sheet w-templates" aria-hidden={running}>
        <div className="w-greeting">
          <span className="w-tag">{GREETING.labelSE}</span>
          <p>
            <FilledText text={GREETING.contentSE} ctx={ctx} blankGaps={running} />
          </p>
        </div>
        <div className="w-pair">
          <div>
            <span className="w-tag">{GREETING.labelEN}</span>
            <p lang="en">
              <FilledText text={GREETING.contentEN} ctx={ctx} blankGaps={running} />
            </p>
          </div>
          <div>
            <span className="w-tag">{GOODBYE.labelSE}</span>
            <p>
              <FilledText text={GOODBYE.contentSE} ctx={ctx} blankGaps={running} />
            </p>
          </div>
        </div>
      </div>
    </figure>
  );
}

const COPIED_MS = 1800;

function ButtonDemo({ platform }: { platform: Platform }) {
  const [forms, setForms] = useState(demoForms);
  const ctx: FillContext = { forms, userName: "" };
  const log = buttonText(platform.kind, "Logg");
  const link = buttonText(platform.kind, "Tåginfo");
  const address = fill(link, ctx);
  const complete = address.gaps.length === 0;
  const missing = [...fill(log, ctx).gaps, ...address.gaps].map((name) => fieldNamed(name)?.cell);
  const set = (key: DemoCell, value: string) =>
    setForms((f) => ({ ...f, ersattning: { ...f.ersattning, [key]: value } }));

  const [copied, setCopied] = useState<{ ok: boolean } | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const open = () => platform.openLink(address.text);

  return (
    <figure className="w-demo">
      <figcaption className="w-caption">Loggar och länkar från ärendet</figcaption>
      <div className="w-sheet w-form">
        <div className="w-head">{MODULE_TITLES.ersattning}</div>
        <div className="w-cells">
          {demoCells.map(({ key, label, kind }) => (
            <label className="w-cell" data-cell={key} data-gap={missing.includes(key) || undefined} key={key}>
              <span>{label}</span>
              {kind === "decision" ? (
                <select value={forms.ersattning[key]} onChange={(e) => set(key, e.target.value)}>
                  {DECISIONS.map((d) => (
                    <option key={d}>{d}</option>
                  ))}
                </select>
              ) : (
                <input
                  value={forms.ersattning[key] ?? ""}
                  maxLength={40}
                  autoComplete="off"
                  onChange={(e) => set(key, e.target.value)}
                />
              )}
            </label>
          ))}
        </div>
        <dl className="w-results">
          <div>
            <dt>
              <button
                type="button"
                className="w-pill"
                onClick={async () => setCopied({ ok: await copyText(fill(log, ctx).text) })}
              >
                <Icon name="copy" size={12} />
                Logg
              </button>
            </dt>
            <dd>
              <FilledText text={log} ctx={ctx} />
              <span className="w-note" role="status">
                {!copied ? "Klicka för att kopiera" : copied.ok ? "Kopierat" : "Det gick inte att kopiera"}
              </span>
            </dd>
          </div>
          <div>
            <dt>
              <button type="button" className="w-pill" disabled={!complete} onClick={open}>
                <Icon name="link" size={12} />
                Tåginfo
              </button>
            </dt>
            <dd>
              {complete ? (
                <a
                  className="w-link"
                  href={address.text}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => {
                    e.preventDefault();
                    open();
                  }}
                >
                  <FilledText text={link} ctx={ctx} />
                </a>
              ) : (
                <FilledText text={link} ctx={ctx} />
              )}
              <span className="w-note">Klicka för att se tåget på sj.se</span>
            </dd>
          </div>
        </dl>
      </div>
    </figure>
  );
}

export function Welcome({ platform, theme, onTheme, onSignIn, onDone }: WelcomeProps) {
  const [name, setName] = useState("");
  const [focused, setFocused] = useState(false);
  /** Nobody at the field and nothing in it: the names write themselves. */
  const idle = !focused && name === "";
  const demo = useTypedNames(idle);
  const finished = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  /** Somebody tried to go on without a name. */
  const [asked, setAsked] = useState(false);
  const formId = useId();
  const nameId = useId();
  const hintId = useId();
  const shownTheme = THEMES.some((t) => t.id === theme) ? theme : DEFAULT_THEME;

  const missing = asked && name.trim() === "";
  const finish = (slimWindow: boolean) => {
    if (finished.current) return;
    if (!name.trim()) {
      setAsked(true);
      field.current?.focus();
      return;
    }
    finished.current = true;
    onDone({ userName: name.trim(), slimWindow });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    finish(false);
  };

  return (
    <main className="w-page" data-theme={shownTheme}>
      <div className="w-grid">
        <div className="w-side">
          <p className="w-mark">SJ Wizard</p>

          <section className="w-intro">
            <h1>Slipp skriva loggen själv</h1>
            <p className="w-lead">
              Fyll i ärendets uppgifter och klicka på en knapp, så är loggen formaterad och kopierad. Du kan
              också skapa egna mallar.
            </p>
            <form id={formId} className="w-name" onSubmit={submit}>
              <label className="w-question" htmlFor={nameId}>
                Vad heter du?
              </label>
              <span className="w-field">
                <input
                  ref={field}
                  id={nameId}
                  aria-invalid={missing || undefined}
                  aria-describedby={missing ? hintId : undefined}
                  value={name}
                  placeholder={demo.name}
                  maxLength={60}
                  autoComplete="given-name"
                  spellCheck={false}
                  onFocus={() => setFocused(true)}
                  onBlur={() => {
                    setFocused(false);
                    if (!name.trim()) setName("");
                  }}
                  onChange={(e) => setName(e.target.value)}
                />
                {demo.typing && (
                  <span className="w-ghost" aria-hidden="true">
                    {demo.name}
                  </span>
                )}
                {missing && (
                  <span id={hintId} className="w-hint" role="alert">
                    Skriv ditt namn först. Det används i mallarna.
                  </span>
                )}
              </span>
            </form>
          </section>

          <section className="w-finish">
            <ThemePicker value={shownTheme} onPick={onTheme} />
            <div className="w-actions">
              <button type="submit" form={formId} className="w-open">
                Kom igång
              </button>
              {onSignIn && (
                <button type="button" className="w-account" onClick={onSignIn}>
                  Har du redan ett konto? <strong>Logga in</strong>
                </button>
              )}
              {platform.openSlimWindow && <SlimButton onClick={() => finish(true)} />}
            </div>
          </section>

          {platform.kind === "web" && (
            <p className="w-store">Allt du skapar sparas bara i den här webbläsaren. Rensar du kakorna försvinner det.</p>
          )}
        </div>

        <div className="w-show">
          <div className="w-demos">
            <NameDemo name={idle ? demo.name : name} running={idle} />
            <ButtonDemo platform={platform} />
          </div>
        </div>
      </div>
    </main>
  );
}

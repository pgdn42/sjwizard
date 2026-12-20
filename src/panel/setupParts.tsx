// What the first visit and the settings have in common.

import { fill, type FillContext } from "./engine";
import { THEMES } from "./ports";
import "./themes.css";
import "./setupParts.css";

/** A text with its fields filled in, and the values marked. */
export function FilledText({ text, ctx, blankGaps = false }: { text: string; ctx: FillContext; blankGaps?: boolean }) {
  return fill(text, ctx).lines.map((parts, i) => (
    <span className="t-line" key={i}>
      {parts.map((part, j) =>
        part.kind === "text" ? (
          part.text
        ) : (
          <mark className={`t-value t-value-${part.kind}`} key={j}>
            {part.kind === "gap" && blankGaps ? "" : part.text}
          </mark>
        )
      )}
    </span>
  ));
}

/** The panel in miniature, in a theme's own colours. */
function Miniature({ theme }: { theme: string }) {
  const cells = (count: number) => (
    <span className="t-mini-cells">
      {Array.from({ length: count }, (_, i) => (
        <span key={i} />
      ))}
    </span>
  );
  return (
    <span className="t-mini" data-theme={theme} aria-hidden="true">
      <span className="t-mini-bar">
        <span />
        <span />
        <span />
      </span>
      <span className="t-mini-module">
        <span className="t-mini-head" />
        {cells(4)}
        {cells(3)}
      </span>
      <span className="t-mini-module">
        <span className="t-mini-head" />
        {cells(2)}
        {cells(2)}
        {cells(2)}
        {cells(2)}
      </span>
    </span>
  );
}

interface ThemePickerProps {
  value: string;
  /** The place it stands in says already what it is. */
  titled?: boolean;
  onPick(theme: string): void;
}

export function ThemePicker({ value, titled = true, onPick }: ThemePickerProps) {
  return (
    <fieldset className="t-themes" aria-label="Tema">
      {titled && <legend className="t-label">Tema</legend>}
      <div className="t-theme-row">
        {THEMES.map(({ id, label }) => (
          <label className="t-theme" key={id}>
            <input type="radio" name="sjwizard-theme" value={id} checked={value === id} onChange={() => onPick(id)} />
            <Miniature theme={id} />
            <span className="t-theme-name">{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** A work window with the tall one beside it. */
function SideBySide() {
  return (
    <svg className="t-pic" viewBox="0 0 92 54" aria-hidden="true">
      <rect className="t-pic-work" x="1" y="5" width="60" height="44" rx="3" />
      <path className="t-pic-work" d="M1 13h60" />
      <path className="t-pic-text" d="M9 22h30M9 28h40M9 34h36M9 40h22" />
      <rect className="t-pic-slim" x="67" y="1" width="24" height="52" rx="3" />
      <path className="t-pic-rows" d="M72 8h8M72 16h14M72 22h14M72 28h14M72 38h14M72 44h14" />
    </svg>
  );
}

export function SlimButton({ onClick }: { onClick(): void }) {
  return (
    <button type="button" className="t-slim" onClick={onClick}>
      <SideBySide />
      <span>
        <strong>Öppna ett smalt fönster</strong>
        <small>Får plats bredvid inContact eller ett annat fönster</small>
      </span>
    </button>
  );
}

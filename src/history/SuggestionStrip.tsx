// The strip across the top of the page: the lines this shift kept typing out
// by hand, offered back as templates.
//
// It is the one part of the history page that is not a record of anything - it
// is a suggestion, and it earns its place at the top only while it has one to
// make. With nothing repeated, or everything repeated already saved, the strip
// is not empty: it is not there.
//
// A card shows one line of the text and nothing else about where it came from.
// Which conversation an agent last said it in is not the point; that they said
// it three times is.

import type { Suggestion } from "./mining";

interface SuggestionStripProps {
  /** Already ordered - the strip draws them as given. */
  suggestions: Suggestion[];
  /** Why saving is unavailable, or undefined when it is not. */
  blockedReason?: string;
  onPromote: (suggestion: Suggestion) => void;
}

export function SuggestionStrip({
  suggestions,
  blockedReason,
  onPromote,
}: SuggestionStripProps) {
  if (suggestions.length === 0) return null;

  return (
    <section className="suggestions" aria-label="Suggested templates">
      <h2 className="suggestions__title">Said more than twice</h2>

      <div className="suggestions__row">
        {suggestions.map((suggestion) => (
          <article key={suggestion.key} className="suggestion">
            {/* The card is one line; the tooltip is the rest of it. */}
            <span className="suggestion__text" title={suggestion.text}>
              {suggestion.text}
            </span>
            <span className="suggestion__count">×{suggestion.count}</span>
            <button
              type="button"
              className="suggestion__save"
              disabled={blockedReason !== undefined}
              title={blockedReason}
              onClick={() => onPromote(suggestion)}
            >
              Save as template
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}

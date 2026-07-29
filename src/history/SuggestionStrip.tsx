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
//
// What the miner counts as one line, though, is often several wordings of it -
// a comma moved, a word swapped - and a card for such a line has a choice to
// offer that a card for a single wording does not. So the Save button gives way
// to a toggle, and the card opens downwards into its wordings: each with its own
// count and its own Save, so what gets written down is the wording the agent
// picks rather than the one they happened to type most.

import { useState } from "react";
import type { Suggestion, Variant } from "./mining";

interface SuggestionStripProps {
  /** Already ordered - the strip draws them as given. */
  suggestions: Suggestion[];
  /** Why saving is unavailable, or undefined when it is not. */
  blockedReason?: string;
  onPromote: (variant: Variant) => void;
}

export function SuggestionStrip({
  suggestions,
  blockedReason,
  onPromote,
}: SuggestionStripProps) {
  // The key of the card standing open, or null for none. One at a time on
  // purpose: the strip is a row to be scanned across, and several cards open at
  // once is a page to be read instead. A key that mining stops returning simply
  // matches nothing, which is the right thing to happen to it.
  const [openKey, setOpenKey] = useState<string | null>(null);

  if (suggestions.length === 0) return null;

  return (
    <section className="suggestions" aria-label="Suggested templates">
      <h2 className="suggestions__title">Said more than twice</h2>

      <div className="suggestions__row">
        {suggestions.map((suggestion) => {
          const { variants } = suggestion;
          const open = openKey === suggestion.key;

          return (
            <article key={suggestion.key} className="suggestion">
              {/* Either way the card is one line, the tooltip is the rest of
                  it, and the count is every wording together. What differs is
                  the end of the line: a Save for a line said one way, and for a
                  line said several ways the toggle to the wordings - the whole
                  line of it, as a button, so the keyboard reaches it too. */}
              {variants.length > 1 ? (
                <button
                  type="button"
                  className="suggestion__head suggestion__head--toggle"
                  aria-expanded={open}
                  onClick={() => setOpenKey(open ? null : suggestion.key)}
                >
                  <span className="suggestion__text" title={suggestion.text}>
                    {suggestion.text}
                  </span>
                  <span className="suggestion__count">×{suggestion.count}</span>
                  <span className="suggestion__toggle">
                    {variants.length} variants {open ? "▴" : "▾"}
                  </span>
                </button>
              ) : (
                <div className="suggestion__head">
                  <span className="suggestion__text" title={suggestion.text}>
                    {suggestion.text}
                  </span>
                  <span className="suggestion__count">×{suggestion.count}</span>
                  <button
                    type="button"
                    className="suggestion__save"
                    disabled={blockedReason !== undefined}
                    title={blockedReason}
                    onClick={() => onPromote(variants[0])}
                  >
                    Save as template
                  </button>
                </div>
              )}

              {/* The wordings themselves, each with the count it earned on its
                  own and a Save that writes down that one and no other. */}
              {open && (
                <ul className="suggestion__variants">
                  {variants.map((variant) => (
                    <li key={variant.key} className="suggestion__variant">
                      <span className="suggestion__text" title={variant.text}>
                        {variant.text}
                      </span>
                      <span className="suggestion__count">×{variant.count}</span>
                      <button
                        type="button"
                        className="suggestion__save"
                        disabled={blockedReason !== undefined}
                        title={blockedReason}
                        onClick={() => onPromote(variant)}
                      >
                        Save
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}

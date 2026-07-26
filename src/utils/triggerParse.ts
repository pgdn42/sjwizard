/**
 * Turns the comma-separated text an agent types in the chat-template modal
 * into the trigger list stored on the doc.
 *
 * Triggers are matched against a lowercased, whitespace-collapsed window of
 * what the agent typed, so they are stored trimmed and lowercased: the modal
 * is where a trigger gets cleaned, and every reader downstream can then treat
 * the stored list as already-normalized.
 *
 * Composition is part of that cleaning. A keyboard or a paste can hand over å
 * as a decomposed "a" plus a combining ring, which is the same glyph as the
 * composed å the agent will type at the caret but not the same string - so
 * every entry is composed to NFC before it is measured or stored.
 *
 * Entries shorter than two non-whitespace characters are dropped. A one-letter
 * trigger would fire on nearly every word an agent starts typing, which reads
 * as the autocomplete misbehaving rather than as a shortcut. The count runs
 * after composing, so it counts glyphs rather than the code units that arrived.
 */
export function parseTriggers(raw: string): string[] {
  const seen = new Set<string>();
  for (const part of raw.split(",")) {
    const trigger = part.trim().toLowerCase().normalize("NFC");
    if (trigger.replace(/\s+/g, "").length < 2) continue;
    seen.add(trigger);
  }
  return [...seen];
}

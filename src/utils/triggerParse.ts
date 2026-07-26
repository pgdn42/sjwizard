/**
 * Turns the comma-separated text an agent types in the chat-template modal
 * into the trigger list stored on the doc.
 *
 * Triggers are matched against a lowercased, whitespace-collapsed window of
 * what the agent typed, so they are stored trimmed and lowercased: the modal
 * is where a trigger gets cleaned, and every reader downstream can then treat
 * the stored list as already-normalized.
 *
 * Entries shorter than two non-whitespace characters are dropped. A one-letter
 * trigger would fire on nearly every word an agent starts typing, which reads
 * as the autocomplete misbehaving rather than as a shortcut.
 */
export function parseTriggers(raw: string): string[] {
  const seen = new Set<string>();
  for (const part of raw.split(",")) {
    const trigger = part.trim().toLowerCase();
    if (trigger.replace(/\s+/g, "").length < 2) continue;
    seen.add(trigger);
  }
  return [...seen];
}

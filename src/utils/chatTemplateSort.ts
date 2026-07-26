import type { ChatTemplateData } from "../types";

/**
 * Applies the user's saved chat-template order.
 *
 * Templates listed in `order` come first, in that order; templates without a
 * saved position go last, alphabetically by Swedish label (matches the old
 * default sorting). Shared by the panel list and the autocomplete mirror so
 * both agree on display order.
 */
export function sortChatTemplates(
  templates: ChatTemplateData[],
  order: string[]
): ChatTemplateData[] {
  const position = new Map(order.map((id, i) => [id, i]));
  return [...templates].sort((a, b) => {
    const posA = position.get(a.id ?? "") ?? Number.MAX_SAFE_INTEGER;
    const posB = position.get(b.id ?? "") ?? Number.MAX_SAFE_INTEGER;
    if (posA !== posB) return posA - posB;
    // Coalesced: legacy Firestore docs can lack labelSE entirely, and a
    // comparator that throws would take the whole panel list down with it.
    return (a.labelSE ?? "").localeCompare(b.labelSE ?? "");
  });
}

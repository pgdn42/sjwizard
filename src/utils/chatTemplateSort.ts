import type { ChatTemplateData } from "../types";

export type ChatLang = "SE" | "EN";

// Legacy Firestore docs can lack any of the four text fields, so every reader
// here coalesces rather than trusting the ChatTemplateData type.
function hasText(value: string | undefined): value is string {
  return Boolean(value?.trim());
}

function contentOf(t: ChatTemplateData, lang: ChatLang): string {
  return (lang === "SE" ? t.contentSE : t.contentEN) ?? "";
}

/**
 * A template can exist in one language only - saved Swedish-first, or promoted
 * from an English chat. A language counts as present when it has content: a
 * label with nothing behind it would insert nothing.
 */
export function hasChatLang(t: ChatTemplateData, lang: ChatLang): boolean {
  return hasText(contentOf(t, lang));
}

/**
 * The label a row shows for one language. A one-language template would
 * otherwise show a blank button, so it borrows the other language's label, and
 * a template saved without any label (a promoted line) falls back to its text.
 */
export function chatTemplateLabel(t: ChatTemplateData, lang: ChatLang): string {
  const other: ChatLang = lang === "SE" ? "EN" : "SE";
  const own = lang === "SE" ? t.labelSE : t.labelEN;
  const borrowed = lang === "SE" ? t.labelEN : t.labelSE;
  for (const candidate of [own, borrowed, contentOf(t, lang), contentOf(t, other)]) {
    if (hasText(candidate)) return candidate.trim();
  }
  return "";
}

/**
 * Search matches either label. Only when a template has no label at all does
 * it match on its text, since the text is then what the row shows; matching
 * on text always would drown label hits in incidental ones.
 */
export function chatTemplateMatches(t: ChatTemplateData, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const labels = [t.labelSE, t.labelEN].filter(hasText);
  const haystack =
    labels.length > 0 ? labels : [t.contentSE, t.contentEN].filter(hasText);
  return haystack.some((s) => s.toLowerCase().includes(q));
}

/**
 * The language a fresh search should land on for a row: the only one it has,
 * or English when the query hit the English label but not the Swedish one,
 * or Swedish by default.
 */
export function preferredChatLang(
  t: ChatTemplateData | undefined,
  query: string
): ChatLang {
  if (!t) return "SE";
  const se = hasChatLang(t, "SE");
  const en = hasChatLang(t, "EN");
  if (se !== en) return se ? "SE" : "EN";
  const q = query.trim().toLowerCase();
  if (q) {
    const matchSE = (t.labelSE ?? "").toLowerCase().includes(q);
    const matchEN = (t.labelEN ?? "").toLowerCase().includes(q);
    if (matchEN && !matchSE) return "EN";
  }
  return "SE";
}

/**
 * The language a row actually uses given the agent's current choice: the
 * choice when the row has it, otherwise the language it does have. Keyboard
 * selection goes through this so Enter never lands on an empty language.
 */
export function effectiveChatLang(t: ChatTemplateData, chosen: ChatLang): ChatLang {
  if (hasChatLang(t, chosen)) return chosen;
  const other: ChatLang = chosen === "SE" ? "EN" : "SE";
  return hasChatLang(t, other) ? other : chosen;
}

/**
 * Applies the user's saved chat-template order.
 *
 * Templates listed in `order` come first, in that order; templates without a
 * saved position go last, alphabetically in Swedish by the label the row shows first
 * (the Swedish label, or the English one for an English-only template, so
 * those do not all sort as "" at the top). Shared by the panel list and the
 * autocomplete mirror so both agree on display order.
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
    // chatTemplateLabel coalesces: legacy Firestore docs can lack labelSE
    // entirely, and a comparator that throws would take the whole panel list
    // down with it.
    return chatTemplateLabel(a, "SE").localeCompare(chatTemplateLabel(b, "SE"), "sv");
  });
}

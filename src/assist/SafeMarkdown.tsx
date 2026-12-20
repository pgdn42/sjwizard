// The small slice of Markdown sj-rag answers use, rendered as React elements.
//
// The text comes from a language model that has read web pages, so it is
// treated as hostile: nothing here goes near dangerouslySetInnerHTML, every
// piece of text reaches React as a string (which React escapes), and a link is
// only a link when its address parses as http or https. Anything the renderer
// does not recognize - a heading, a stray marker, an unclosed bracket - is
// shown as the text it is.
//
// What it does recognize: paragraphs (split on blank lines) with their line
// breaks, "- " and "* " bullet lines, **bold**, [text](url) links, and bare
// https URLs.
import type { ReactNode } from "react";

interface SafeMarkdownProps {
  text: string;
  className?: string;
}

type Block =
  | { kind: "paragraph"; lines: string[] }
  | { kind: "list"; items: string[] };

const BULLET = /^\s*[-*]\s+(.*)$/;

/**
 * Bold, a Markdown link, or a bare https URL - whichever starts first. Bold is
 * non-greedy and must hold something, so "**" on its own, or an unclosed pair,
 * never matches and stays text.
 */
const INLINE =
  /\*\*(.+?)\*\*|\[([^\]\n]+)\]\(([^)\s]+)\)|(https:\/\/[^\s<>"'()[\]]+)/g;

/** Sentence punctuation a bare URL is far more likely to be followed by than to end in. */
const TRAILING_PUNCTUATION = /[.,;:!?]+$/;

export function SafeMarkdown({ text, className }: SafeMarkdownProps) {
  return (
    <div className={className}>
      {toBlocks(text).map((block, index) =>
        block.kind === "list" ? (
          <ul key={index}>
            {block.items.map((item, itemIndex) => (
              <li key={itemIndex}>{inline(item, true)}</li>
            ))}
          </ul>
        ) : (
          <p key={index}>
            {block.lines.map((line, lineIndex) => (
              <span key={lineIndex}>
                {lineIndex > 0 && <br />}
                {inline(line, true)}
              </span>
            ))}
          </p>
        )
      )}
    </div>
  );
}

/**
 * The text as paragraphs and lists. A blank line ends a paragraph; a run of
 * bullet lines is one list, and a plain line after it starts a new paragraph.
 */
function toBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let current: Block | null = null;

  for (const line of String(text ?? "").split(/\r?\n/)) {
    if (!line.trim()) {
      current = null;
      continue;
    }

    const bullet = BULLET.exec(line);
    if (bullet) {
      if (current?.kind !== "list") {
        current = { kind: "list", items: [] };
        blocks.push(current);
      }
      current.items.push(bullet[1]);
    } else {
      if (current?.kind !== "paragraph") {
        current = { kind: "paragraph", lines: [] };
        blocks.push(current);
      }
      current.lines.push(line);
    }
  }
  return blocks;
}

/**
 * One line's inline markup. Inside bold, links are still read but bold is not,
 * so a marker can never open a second level.
 */
function inline(text: string, allowBold: boolean): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;

  for (const match of text.matchAll(INLINE)) {
    const [whole, bold, label, href, bare] = match;
    const start = match.index ?? 0;

    if (bold !== undefined && !allowBold) continue;

    if (start > last) out.push(text.slice(last, start));
    const key = out.length;

    if (bold !== undefined) {
      out.push(<strong key={key}>{inline(bold, false)}</strong>);
      last = start + whole.length;
    } else if (label !== undefined) {
      out.push(
        safeHref(href) ? (
          <a key={key} href={href} target="_blank" rel="noopener noreferrer">
            {label}
          </a>
        ) : (
          label
        )
      );
      last = start + whole.length;
    } else {
      // The punctuation that ends the sentence stays outside the link.
      const url = bare.replace(TRAILING_PUNCTUATION, "");
      out.push(
        safeHref(url) ? (
          <a key={key} href={url} target="_blank" rel="noopener noreferrer">
            {url}
          </a>
        ) : (
          url
        )
      );
      last = start + url.length;
    }
  }

  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** True only for an address that parses and is plain http or https. */
function safeHref(href: string): boolean {
  try {
    const { protocol } = new URL(href);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

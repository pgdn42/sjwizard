// The ghost: one faint line of text drawn on top of the page at the caret.
//
// It is a single fixed-position div parked on document.documentElement, never
// inside the editor - a node inside a Lexical contenteditable would be picked
// up by its reconciler and end up in the message the agent sends. Because it
// lives outside, it has to borrow the composer's typography to line up with
// the real text, which is what styleSource is for.

export interface GhostAnchor {
  /** Viewport x of the caret. */
  x: number;
  /** Viewport y of the top of the caret's line box. */
  y: number;
  /** Height of the caret's line box. */
  height: number;
}

/** How much of the composer's text colour is left for the suggestion. */
const GHOST_ALPHA = 0.45;

let ghost: HTMLDivElement | null = null;
let visible = false;

function ensureGhost(): HTMLDivElement {
  if (!ghost || !ghost.isConnected) {
    const node = document.createElement("div");
    node.setAttribute("data-sjw-ghost", "");
    node.setAttribute("aria-hidden", "true");
    document.documentElement.appendChild(node);
    ghost = node;
  }
  return ghost;
}

/**
 * Draws `text` at `anchor`, wearing `styleSource`'s typography and a faded
 * version of its colour. Anything past `maxRightX` (the composer's content-box
 * right edge) is clipped to an ellipsis instead of spilling across the page.
 */
export function showGhost(
  anchor: GhostAnchor,
  text: string,
  styleSource: HTMLElement,
  maxRightX: number
): void {
  const node = ensureGhost();
  const source = window.getComputedStyle(styleSource);
  const lineHeight =
    source.lineHeight && source.lineHeight !== "normal"
      ? source.lineHeight
      : `${anchor.height}px`;
  // The anchor is the caret's own box, which is the text's height, not the
  // line's. Half the leading has to come off the top or the ghost sits a
  // fraction of a line below the real text and the illusion breaks.
  const leading = (parseFloat(lineHeight) || anchor.height) - anchor.height;
  const top = anchor.y - (leading > 0 ? leading / 2 : 0);

  node.textContent = text;
  // Set per property rather than through cssText: one odd computed value then
  // costs one declaration instead of the whole rule.
  Object.assign(node.style, {
    position: "fixed",
    display: "block",
    left: `${anchor.x}px`,
    top: `${top}px`,
    maxWidth: `${Math.max(0, maxRightX - anchor.x)}px`,
    pointerEvents: "none",
    userSelect: "none",
    zIndex: "2147483647",
    whiteSpace: "pre",
    overflow: "hidden",
    textOverflow: "ellipsis",
    margin: "0",
    padding: "0",
    border: "0",
    background: "transparent",
    fontFamily: source.fontFamily,
    fontSize: source.fontSize,
    fontWeight: source.fontWeight,
    fontStyle: source.fontStyle,
    letterSpacing: source.letterSpacing,
    lineHeight,
    color: fade(source.color),
  });
  visible = true;
}

export function hideGhost(): void {
  visible = false;
  if (!ghost) return;
  ghost.style.display = "none";
  ghost.textContent = "";
}

export function isGhostVisible(): boolean {
  return visible && !!ghost && ghost.isConnected;
}

/** Removes the overlay entirely. Only teardown needs this. */
export function destroyGhost(): void {
  visible = false;
  ghost?.remove();
  ghost = null;
}

/** `rgb(...)`/`rgba(...)` -> the same colour at ghost opacity. */
function fade(color: string): string {
  const parts = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(color);
  if (!parts) return `rgba(128, 128, 128, ${GHOST_ALPHA})`;
  return `rgba(${parts[1]}, ${parts[2]}, ${parts[3]}, ${GHOST_ALPHA})`;
}

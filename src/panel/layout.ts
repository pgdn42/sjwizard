// How modules fill the panel's grid: six columns, row after row.

import type { ModuleLayout, ModuleSpan } from "../types";

const COLUMNS = 6;
const SPANS: Record<ModuleSpan, number> = { full: 6, "1/2": 3, "1/3": 2, "2/3": 4 };
export const columnsOf = (span: ModuleSpan | undefined) => SPANS[span ?? "full"] ?? COLUMNS;

/**
 * The rows of the grid, with the one Noteringar is in taking what the others
 * leave of the window. The lists get their full height before it gets anything:
 * that is how a grid shares its space between `auto` and `1fr`.
 */
export function rowsFor(modules: ModuleLayout[]): string | undefined {
  let row = 0;
  let used = 0;
  for (const { id, span, isCollapsed, bodyHeight } of modules) {
    const columns = columnsOf(span);
    if (used + columns > COLUMNS) {
      row++;
      used = 0;
    }
    used += columns;
    if (id !== "notes") continue;
    if (isCollapsed || typeof bodyHeight === "number") return undefined;
    return row > 0 ? `repeat(${row}, auto) 1fr` : "1fr";
  }
  return undefined;
}

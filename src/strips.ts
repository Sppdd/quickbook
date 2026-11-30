import type { Rect } from "./templates";
import type { Line } from "./types";

/** Splits a table rect into n horizontal slices that overlap a little so no row is cut in half in both. */
export function stripRects([x, y, w, h]: Rect, n: number, overlap = 0.12): Rect[] {
  n = Math.max(1, Math.round(n));
  const sh = h / n, ov = n > 1 ? sh * overlap : 0;
  return Array.from({ length: n }, (_, i) => {
    const y0 = y + i * sh - (i > 0 ? ov : 0), y1 = y + (i + 1) * sh + (i < n - 1 ? ov : 0);
    return [x, y0, w, y1 - y0] as Rect;
  });
}

const key = (l: Line) => [l.itemName, l.quantity, l.unitPrice, l.lineTotal].join("|");
// shortcut: drops rows identical to one of the previous 4 rows, so two genuinely identical rows at a slice border merge; user can re-add.
export function mergeStrip(acc: Line[], next: Line[]): Line[] {
  const tail = new Set(acc.slice(-4).map(key));
  return [...acc, ...next.filter((l) => !tail.has(key(l)))];
}

/** Same overlap de-dupe as mergeStrip, for free-form rows of cells. */
export function mergeRows(acc: string[][], next: string[][]): string[][] {
  const tail = new Set(acc.slice(-4).map((r) => r.join("\u0001")));
  return [...acc, ...next.filter((r) => !tail.has(r.join("\u0001")))];
}

import type { Doc, Line } from "./types";

export const TOL = 0.01; // tolerance for rounding on printed totals

const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(TOL, Math.abs(b) * 0.001);

/** Marks bad lines in place and returns true when the document needs review. */
export function validate(d: Pick<Doc, "supplier" | "date" | "total" | "lines">): boolean {
  let review = !d.supplier || !d.date || d.lines.length === 0;
  for (const l of d.lines) {
    l.bad = lineBad(l);
    review ||= l.bad;
  }
  if (d.total != null && d.lines.length) {
    const sum = d.lines.reduce((s, l) => s + (l.lineType === "return" ? -1 : 1) * Math.abs(l.lineTotal ?? 0), 0);
    // Accept either signed or all-positive sums, since printed totals vary.
    const abs = d.lines.reduce((s, l) => s + Math.abs(l.lineTotal ?? 0), 0);
    if (!close(sum, d.total) && !close(abs, d.total)) review = true;
  } else if (d.total == null) review = true;
  return review;
}

export function lineBad(l: Line): boolean {
  if (!l.itemName || l.quantity == null || l.unitPrice == null || l.lineTotal == null) return true;
  return !close(l.quantity * l.unitPrice, l.lineTotal);
}

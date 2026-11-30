// Stage 2 of extraction, the deterministic part: turn the raw "as printed" table into our invoice fields.
// The model only decides WHICH printed column is which and how item names are spelled; every number is
// copied from the raw cells here, so a model can never change a printed digit.
import type { Doc, Line, Source, Transcript } from "./types";
import { validate } from "./validate";

export const FIELDS = ["itemCode", "itemName", "unit", "quantity", "unitPrice", "lineTotal"] as const;
export type Field = (typeof FIELDS)[number];
export type ColumnMap = Record<Field, number>; // printed column index, or -1

export interface Plan {
  supplier: string; documentType: Doc["docType"]; invoiceNumber: string; date: string; currency: Doc["currency"];
  columnMap: ColumnMap; skipRows: number[]; returnRows: number[]; names: { row: number; name: string }[];
  totalField: string; previousBalanceField: string; remainingBalanceField: string;
}

/** "162,500" · "١٦٢٬٥٠٠" · "12.5" · "12٫5" · "IQD 3,500" → number; anything without digits → null. */
export function parseNum(s: unknown): number | null {
  if (s == null) return null;
  let t = String(s).replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x6f0));
  t = t.replace(/٫/g, ".").replace(/[,٬،\s]/g, "");
  const neg = /^-|\(.*\)$/.test(t);
  const m = t.match(/\d+(\.\d+)?/);
  if (!m) return null;
  return (neg ? -1 : 1) * Number(m[0]);
}

const TOTAL_RE = /مجموع|المجموع|الاجمالي|الإجمالي|اجمالي|إجمالي|صافي|total|amount due/i;
const PREV_RE = /سابق|previous|opening/i;
const REMAIN_RE = /متبقي|المتبقي|باقي|الباقي|رصيد|balance|remaining/i;
const RETURN_RE = /مرتجع|ارجاع|إرجاع|return/i;

/** Find a value among the header/footer label-value pairs: the plan's label first, then a pattern. */
function fieldValue(t: Transcript, label: string, re: RegExp, avoid?: RegExp): number | null {
  const all = [...t.footerFields, ...t.headerFields];
  const exact = label && all.find((f) => f.label.trim() === label.trim());
  if (exact) return parseNum(exact.value);
  const hit = all.find((f) => re.test(f.label) && !(avoid && avoid.test(f.label)));
  return hit ? parseNum(hit.value) : null;
}

/** Build the invoice from the raw table + the column plan. Pure; used after the model call and when a person remaps a column. */
export function deriveDoc(t: Transcript, p: Plan, source: Source): Doc {
  const cell = (row: string[], f: Field) => (p.columnMap[f] >= 0 ? (row[p.columnMap[f]] ?? "").trim() : "");
  const skip = new Set(p.skipRows), returns = new Set(p.returnRows), names = new Map(p.names.map((x) => [x.row, x.name.trim()]));
  const lines: Line[] = [];
  t.rows.forEach((row, i) => {
    if (skip.has(i) || row.every((c) => !c.trim())) return;
    const rawName = cell(row, "itemName");
    const l: Line = {
      itemCode: cell(row, "itemCode"), itemName: names.get(i) || rawName, unit: cell(row, "unit"),
      quantity: parseNum(cell(row, "quantity")), unitPrice: parseNum(cell(row, "unitPrice")), lineTotal: parseNum(cell(row, "lineTotal")),
      lineType: returns.has(i) || RETURN_RE.test(row.join(" ")) ? "return" : "sale", rawRow: i,
    };
    if (names.get(i) && names.get(i) !== rawName) l.rawName = rawName;
    fillGap(l);
    lines.push(l);
  });
  const d: Doc = {
    id: crypto.randomUUID(), supplier: p.supplier, docType: p.documentType ?? "purchase", invoiceNumber: p.invoiceNumber,
    date: p.date, currency: p.currency === "USD" ? "USD" : "IQD",
    total: fieldValue(t, p.totalField, TOTAL_RE, PREV_RE), previousBalance: fieldValue(t, p.previousBalanceField, PREV_RE),
    remainingBalance: fieldValue(t, p.remainingBalanceField, REMAIN_RE, PREV_RE),
    lines, inferenceSource: source, needsReview: false, createdAt: Date.now(),
  };
  d.needsReview = validate(d);
  return d;
}

/** If exactly one of qty / price / total is missing, compute it from the other two. Never overwrites a printed value. */
export function fillGap(l: Line) {
  const { quantity: q, unitPrice: p, lineTotal: t } = l;
  const missing = [q, p, t].filter((x) => x == null).length;
  if (missing !== 1) return;
  if (t == null) { l.lineTotal = +(q! * p!).toFixed(2); l.filled = ["lineTotal"]; }
  else if (p == null && q) { l.unitPrice = +(t / q).toFixed(2); l.filled = ["unitPrice"]; }
  else if (q == null && p) { l.quantity = +(t / p).toFixed(3); l.filled = ["quantity"]; }
}

/** A first guess at the column map from header words, used when the model call fails and as a hint. */
export function guessColumns(cols: string[]): ColumnMap {
  const find = (re: RegExp) => cols.findIndex((c) => re.test(c));
  return {
    itemCode: find(/رمز|كود|code|رقم المادة/i), itemName: find(/اسم|المادة|الماده|البيان|الصنف|التفاصيل|item|description/i),
    unit: find(/وحدة|الوحدة|unit/i), quantity: find(/كمية|الكمية|العدد|عدد|qty|quantity/i),
    unitPrice: find(/سعر|السعر|الفئة|price|rate/i), lineTotal: find(/المبلغ|مبلغ|المجموع|الاجمالي|الإجمالي|total|amount/i),
  };
}

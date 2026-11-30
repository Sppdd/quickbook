import type { Doc, Transcript } from "./types";
const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

export function download(name: string, rows: unknown[][]) {
  // BOM so Excel opens Arabic as UTF-8.
  const text = "﻿" + rows.map((r) => r.map(esc).join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}

/** CSV rows laid out like the receipt: header fields, the table with its own columns, footer fields. */
export const transcriptRows = (t: Transcript): unknown[][] => [
  ...t.headerFields.map((f) => [f.label, f.value]), [], t.columns, ...t.rows, [], ...t.footerFields.map((f) => [f.label, f.value]),
];

export const INVOICE_HEAD = ["invoiceId", "supplier", "docType", "invoiceNumber", "date", "currency", "invoiceTotal", "previousBalance", "remainingBalance", "itemCode", "itemName", "unit", "quantity", "unitPrice", "lineTotal", "lineType", "source", "escalated"];
/** One CSV row per invoice line, header fields repeated, so it imports into any spreadsheet or accounting tool. */
export const invoiceRows = (docs: (Doc & { escalated?: boolean })[]): unknown[][] => [INVOICE_HEAD,
  ...docs.flatMap((d) => (d.lines.length ? d.lines : [null]).map((l) => [d.id, d.supplier, d.docType, d.invoiceNumber, d.date, d.currency, d.total, d.previousBalance, d.remainingBalance,
    l?.itemCode, l?.itemName, l?.unit, l?.quantity, l?.unitPrice, l?.lineTotal, l?.lineType, d.inferenceSource, d.escalated ?? false]))];

export function downloadJson(name: string, data: unknown) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}

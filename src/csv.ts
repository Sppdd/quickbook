import type { Transcript } from "./types";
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

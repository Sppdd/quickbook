// Layout-aware chunking (Reducto style): headings travel with their section, tables stay whole
// (or split with the header row repeated), small paragraphs merge. Pure, so it is unit-tested.

export type BlockType = "heading" | "paragraph" | "table" | "key_value" | "list" | "figure" | "signature";
export interface Block {
  id: string; type: BlockType; markdown: string;
  table?: { columns: string[]; rows: { cells: string[] }[] };
  bbox?: number[]; confidence?: number;
}
export interface Page { page: number; blocks: Block[] }
export interface Parsed { title: string; language: string; summary: string; pages: Page[] }
export interface Chunk { text: string; page: number; blockIds: string[]; kind: "text" | "table" | "fields" }

const MAX = 900, TABLE_ROWS = 25;
const esc = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

export function tableMarkdown(t: NonNullable<Block["table"]>, rows = t.rows): string {
  const head = `| ${t.columns.map(esc).join(" | ")} |\n|${t.columns.map(() => "---").join("|")}|`;
  return [head, ...rows.map((r) => `| ${r.cells.map(esc).join(" | ")} |`)].join("\n");
}

export function chunkDocument(doc: Parsed): Chunk[] {
  const out: Chunk[] = [];
  let section = doc.title || "";
  let buf: { text: string; page: number; ids: string[] } | null = null;
  const prefix = () => (section ? `${section} › ` : "");
  const flush = () => { if (buf?.text.trim()) out.push({ text: buf.text.trim(), page: buf.page, blockIds: buf.ids, kind: "text" }); buf = null; };

  for (const p of doc.pages) for (const b of p.blocks) {
    const md = (b.markdown ?? "").trim();
    if (b.type === "heading") { flush(); section = md.replace(/^#+\s*/, "") || section; continue; }
    if (b.type === "table" && b.table?.columns?.length) {
      flush();
      const rows = b.table.rows ?? [];
      for (let i = 0; i < Math.max(rows.length, 1); i += TABLE_ROWS) {
        const part = rows.slice(i, i + TABLE_ROWS);
        const note = rows.length > TABLE_ROWS ? ` (rows ${i + 1}–${i + part.length} of ${rows.length})` : "";
        out.push({ text: `${prefix()}Table${note}\n${tableMarkdown(b.table, part)}`, page: p.page, blockIds: [b.id], kind: "table" });
      }
      continue;
    }
    if (b.type === "key_value") {
      flush();
      out.push({ text: `${prefix()}${md}`, page: p.page, blockIds: [b.id], kind: "fields" });
      continue;
    }
    if (!md) continue;
    // Paragraphs, lists, figures, signatures: merge into ~900-char chunks within a page.
    if (buf && (buf.page !== p.page || buf.text.length + md.length > MAX)) flush();
    if (!buf) buf = { text: prefix(), page: p.page, ids: [] };
    if (md.length > MAX) {
      for (let i = 0; i < md.length; i += MAX) out.push({ text: `${prefix()}${md.slice(i, i + MAX)}`, page: p.page, blockIds: [b.id], kind: "text" });
      buf = null;
      continue;
    }
    buf.text += (buf.ids.length ? "\n\n" : "") + md;
    buf.ids.push(b.id);
  }
  flush();
  return out;
}

/** An approved invoice as one searchable chunk: header facts + the lines as a Markdown table. */
export function invoiceChunk(inv: {
  supplier: string; invoiceNumber: string; date: string; currency: string; total: number | null;
  previousBalance?: number | null; remainingBalance?: number | null;
  lines: { itemName: string; quantity: number | null; unitPrice: number | null; lineTotal: number | null; lineType: string }[];
}): string {
  const head = `Invoice ${inv.invoiceNumber || "(no number)"} from ${inv.supplier || "unknown supplier"} dated ${inv.date || "unknown"}, currency ${inv.currency}, total ${inv.total ?? "unknown"}`
    + (inv.previousBalance != null ? `, previous balance ${inv.previousBalance}` : "") + (inv.remainingBalance != null ? `, remaining balance ${inv.remainingBalance}` : "") + ".";
  const table = tableMarkdown({ columns: ["Item", "Qty", "Unit price", "Line total", "Kind"], rows: inv.lines.map((l) => ({ cells: [l.itemName, String(l.quantity ?? ""), String(l.unitPrice ?? ""), String(l.lineTotal ?? ""), l.lineType] })) });
  return `${head}\n${table}`;
}

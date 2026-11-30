import { describe, expect, it } from "vitest";
import { chunkDocument, invoiceChunk, type Parsed } from "./chunk";

const doc = (blocks: Parsed["pages"][number]["blocks"], page = 1): Parsed => ({ title: "Supply contract", language: "en", summary: "", pages: [{ page, blocks }] });

describe("chunkDocument", () => {
  it("carries the current heading into following chunks and merges short paragraphs", () => {
    const c = chunkDocument(doc([
      { id: "h1", type: "heading", markdown: "## Payment terms" },
      { id: "p1", type: "paragraph", markdown: "Pay within 30 days." },
      { id: "p2", type: "paragraph", markdown: "Late fees apply." },
    ]));
    expect(c).toHaveLength(1);
    expect(c[0].text).toBe("Payment terms › Pay within 30 days.\n\nLate fees apply.");
    expect(c[0].blockIds).toEqual(["p1", "p2"]);
  });

  it("keeps a table as its own chunk and splits long tables with the header repeated", () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ cells: [`item ${i}`, String(i)] }));
    const c = chunkDocument(doc([{ id: "t1", type: "table", markdown: "", table: { columns: ["Item", "Qty"], rows } }]));
    expect(c).toHaveLength(2);
    expect(c.every((x) => x.kind === "table" && x.text.includes("| Item | Qty |"))).toBe(true);
    expect(c[1].text).toContain("rows 26–30 of 30");
  });

  it("never lets a text chunk grow past the size limit and keeps page numbers", () => {
    const long = "word ".repeat(400);
    const c = chunkDocument({ title: "", language: "en", summary: "", pages: [{ page: 2, blocks: [{ id: "x", type: "paragraph", markdown: long }] }] });
    expect(c.length).toBeGreaterThan(1);
    expect(c.every((x) => x.text.length <= 900 && x.page === 2)).toBe(true);
  });

  it("puts key-value blocks in their own chunk", () => {
    const c = chunkDocument(doc([{ id: "k", type: "key_value", markdown: "**Invoice no:** 4521\n**Date:** 2026-11-18" }]));
    expect(c[0]).toMatchObject({ kind: "fields", blockIds: ["k"] });
  });
});

describe("invoiceChunk", () => {
  it("writes header facts and a line table", () => {
    const t = invoiceChunk({ supplier: "Aswar", invoiceNumber: "4521", date: "2026-11-18", currency: "IQD", total: 84000, lines: [{ itemName: "Spot | 10W", quantity: 24, unitPrice: 3500, lineTotal: 84000, lineType: "sale" }] });
    expect(t).toContain("Invoice 4521 from Aswar dated 2026-11-18");
    expect(t).toContain("| Spot \\| 10W | 24 | 3500 | 84000 | sale |");
  });
});

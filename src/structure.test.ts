import { describe, expect, it } from "vitest";
import { deriveDoc, guessColumns, parseNum, type Plan } from "./structure";
import type { Transcript } from "./types";

const raw: Transcript = {
  id: "t", inferenceSource: "on-device", createdAt: 0,
  headerFields: [{ label: "التاريخ", value: "2026/11/18" }],
  columns: ["اسم المادة", "الكمية", "السعر", "المبلغ"],
  rows: [
    ["سبوت لايت 10 واط", "24", "3,500", "84,000"],
    ["شريط ليد", "١٠", "١٢٬٠٠٠", ""],          // missing total → filled
    ["المجموع الفرعي", "", "", "84,000"],        // a sub-total row the plan skips
    ["محول مرتجع", "2", "8500", "17000"],        // a return line
  ],
  footerFields: [{ label: "الرصيد السابق", value: "50,000" }, { label: "المجموع", value: "221,000" }],
};
const plan = (over: Partial<Plan> = {}): Plan => ({
  supplier: "أسوار", documentType: "purchase", invoiceNumber: "4521", date: "2026-11-18", currency: "IQD",
  columnMap: { itemCode: -1, itemName: 0, unit: -1, quantity: 1, unitPrice: 2, lineTotal: 3 },
  skipRows: [2], returnRows: [], names: [{ row: 0, name: "سبوت لايت 10W" }],
  totalField: "", previousBalanceField: "", remainingBalanceField: "", ...over,
});

describe("parseNum", () => {
  it("reads separators and Eastern digits", () => {
    expect(parseNum("162,500")).toBe(162500);
    expect(parseNum("١٦٢٬٥٠٠")).toBe(162500);
    expect(parseNum("12٫5")).toBe(12.5);
    expect(parseNum("IQD 3,500")).toBe(3500);
    expect(parseNum("")).toBeNull();
    expect(parseNum("—")).toBeNull();
  });
});

describe("deriveDoc", () => {
  const d = deriveDoc(raw, plan(), "on-device");
  it("copies numbers from raw cells through the column map and skips planned rows", () => {
    expect(d.lines.length).toBe(3);
    expect(d.lines[0]).toMatchObject({ quantity: 24, unitPrice: 3500, lineTotal: 84000, itemName: "سبوت لايت 10W", rawName: "سبوت لايت 10 واط" });
  });
  it("fills exactly one missing value and marks it, never overwriting printed ones", () => {
    expect(d.lines[1]).toMatchObject({ quantity: 10, unitPrice: 12000, lineTotal: 120000, filled: ["lineTotal"] });
    expect(d.lines[0].filled).toBeUndefined();
  });
  it("detects return lines and footer totals without the model", () => {
    expect(d.lines[2].lineType).toBe("return");
    expect(d.total).toBe(221000);
    expect(d.previousBalance).toBe(50000);
  });
  it("re-derives when a person remaps columns", () => {
    const swapped = deriveDoc(raw, plan({ columnMap: { itemCode: -1, itemName: 0, unit: -1, quantity: 2, unitPrice: 1, lineTotal: 3 } }), "cloud");
    expect(swapped.lines[0]).toMatchObject({ quantity: 3500, unitPrice: 24 });
  });
  it("guesses columns from Arabic headers", () => {
    expect(guessColumns(raw.columns)).toMatchObject({ itemName: 0, quantity: 1, unitPrice: 2, lineTotal: 3 });
  });
});

import { describe, expect, it } from "vitest";
import { dateRange, retrieve } from "./retrieve";
import { sharpness } from "./prep";
import type { Invoice } from "./types";

const inv = (id: string, supplier: string, date: string, item: string, price: number): Invoice => ({
  id, scanId: id, supplier, date, docType: "purchase", invoiceNumber: id, currency: "IQD", total: price, previousBalance: null, remainingBalance: null,
  lines: [{ itemCode: "", itemName: item, unit: "", quantity: 1, unitPrice: price, lineTotal: price, lineType: "sale" }],
  inferenceSource: "on-device", needsReview: false, createdAt: 0, raw: "", verifiedRows: 1, flaggedRows: 0, escalated: false, approvedAt: 0,
});

describe("ask retrieval", () => {
  const now = new Date("2026-11-30T12:00:00Z");
  it("parses last month in English and Arabic", () => {
    expect(dateRange("what did I pay last month", now)).toEqual(["2026-10-01", "2026-10-31"]);
    expect(dateRange("كم دفعت الشهر الماضي", now)).toEqual(["2026-10-01", "2026-10-31"]);
    expect(dateRange("total", now)).toBeNull();
  });
  it("filters by supplier, item and date and computes price change in code", () => {
    const all = [inv("a", "Aswar", "2026-10-03", "سبوت لايت", 1000), inv("b", "Aswar", "2026-10-20", "سبوت لايت", 1100), inv("c", "Other", "2026-10-05", "cable", 50), inv("d", "Aswar", "2026-09-01", "سبوت لايت", 900)];
    const r = retrieve("what did I pay Aswar for سبوت لايت last month", all, [{ name: "سبوت لايت", aliases: ["spotlight"] }], now);
    expect(r.rows.length).toBe(2);
    expect((r.computed.spendBySupplier as any)["Aswar (IQD)"]).toBe(2100);
    expect((r.computed.priceChanges as any)[0].changePct).toBe(10);
    expect(r.trend).toBe(false);
    expect(retrieve("which supplier raised prices most", all, [], now).trend).toBe(true);
  });
});

describe("photo sharpness", () => {
  it("is higher for a sharp edge than a flat image", () => {
    const w = 20, h = 20, flat = new Float32Array(w * h).fill(128), edge = new Float32Array(w * h).map((_, i) => (i % w < 10 ? 0 : 255));
    expect(sharpness(edge, w, h)).toBeGreaterThan(sharpness(flat, w, h));
    expect(sharpness(flat, w, h)).toBe(0);
  });
});

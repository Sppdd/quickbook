import { describe, expect, it } from "vitest";
import { validate } from "./validate";
import type { Line } from "./types";

const L = (q: number | null, p: number | null, t: number | null, lineType: Line["lineType"] = "sale"): Line =>
  ({ itemCode: "", itemName: "x", unit: "", quantity: q, unitPrice: p, lineTotal: t, lineType });
const doc = (lines: Line[], total: number | null) => ({ supplier: "s", date: "2026-01-01", total, lines });

describe("validate", () => {
  it("passes consistent doc", () => expect(validate(doc([L(2, 5, 10), L(1, 3, 3)], 13))).toBe(false));
  it("flags qty*price mismatch", () => {
    const d = doc([L(2, 5, 11)], 11);
    expect(validate(d)).toBe(true);
    expect(d.lines[0].bad).toBe(true);
  });
  it("flags total mismatch", () => expect(validate(doc([L(2, 5, 10)], 99))).toBe(true));
  it("flags empty fields", () => expect(validate(doc([L(null, 5, 10)], 10))).toBe(true));
  it("handles returns in totals", () => expect(validate(doc([L(2, 5, 10), L(1, 3, 3, "return")], 7))).toBe(false));
});

import { dupKey } from "./store";
describe("duplicate key", () => {
  it("matches the same invoice across digit styles, spacing and case", () => {
    expect(dupKey("شركة أسوار", "INV 4521")).toBe(dupKey("شركة اسوار ", "inv-٤٥٢١"));
    expect(dupKey("Aswar", "4521")).not.toBe(dupKey("Aswar", "4522"));
    expect(dupKey("Aswar", "")).toBe("");
  });
});

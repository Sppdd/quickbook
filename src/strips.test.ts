import { describe, expect, it } from "vitest";
import { mergeRows, mergeStrip, stripRects } from "./strips";
import type { Line } from "./types";

const L = (n: string, t: number): Line => ({ itemCode: "", itemName: n, unit: "", quantity: 1, unitPrice: t, lineTotal: t, lineType: "sale" });

describe("strips", () => {
  it("covers the whole table with overlap", () => {
    const r = stripRects([0, 0.2, 1, 0.6], 3);
    expect(r).toHaveLength(3);
    expect(r[0][1]).toBeCloseTo(0.2);
    expect(r[2][1] + r[2][3]).toBeCloseTo(0.8);
    expect(r[1][1]).toBeLessThan(r[0][1] + r[0][3]);
  });
  it("dedupes rows repeated in the overlap", () => {
    expect(mergeStrip([L("a", 1), L("b", 2)], [L("b", 2), L("c", 3)]).map((l) => l.itemName)).toEqual(["a", "b", "c"]);
  });
  it("dedupes free-form rows", () => {
    expect(mergeRows([["a", "1"], ["b", "2"]], [["b", "2"], ["c", "3"]])).toEqual([["a", "1"], ["b", "2"], ["c", "3"]]);
  });
});

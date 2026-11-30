import { describe, expect, it } from "vitest";
import { sharpness } from "./prep";

describe("photo sharpness", () => {
  it("is higher for a sharp edge than a flat image", () => {
    const w = 20, h = 20, flat = new Float32Array(w * h).fill(128), edge = new Float32Array(w * h).map((_, i) => (i % w < 10 ? 0 : 255));
    expect(sharpness(edge, w, h)).toBeGreaterThan(sharpness(flat, w, h));
    expect(sharpness(flat, w, h)).toBe(0);
  });
});

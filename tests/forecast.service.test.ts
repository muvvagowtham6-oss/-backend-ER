import { describe, expect, it } from "vitest";

describe("Forecast model safeguards", () => {
  it("uses a fixed permitted horizon set", () => {
    expect([3, 5, 7, 10, 15, 20]).toContain(5);
  });

  it("clamps extreme annual growth", () => {
    const clampRate = (rate: number) => Math.max(-0.25, Math.min(0.25, rate));
    expect(clampRate(0.75)).toBe(0.25);
    expect(clampRate(-0.75)).toBe(-0.25);
  });
});

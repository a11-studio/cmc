import { describe, expect, it } from "vitest";
import { exposureSideLabel, exposureSplit } from "@/lib/arena/exposure";

describe("exposureSplit", () => {
  it("reads a fully deployed short book as deployed, not as cash", () => {
    // Richard Dennis on 8 Dec 2026: equity 14,556, shorts worth 13,874, ledger cash 28,429.
    const split = exposureSplit(14_556, 13_874, 13_874);

    expect(split.grossPercent).toBeCloseTo(95.3, 1);
    expect(split.unused).toBeCloseTo(682, 0);
    expect(split.unusedPercent).toBeCloseTo(4.7, 1);
    expect(exposureSideLabel(split)).toBe("95% short");
  });

  it("labels long, mixed and flat books", () => {
    expect(exposureSideLabel(exposureSplit(10_000, 4_000))).toBe("40% long");
    expect(exposureSideLabel(exposureSplit(10_000, 5_000, 2_000))).toBe("L 30% · S 20%");
    expect(exposureSideLabel(exposureSplit(10_000, 0))).toBe("flat");
    expect(exposureSplit(10_000, 0).unusedPercent).toBe(100);
  });

  it("never reports unused capital above equity or below zero", () => {
    expect(exposureSplit(10_000, 11_000, 11_000).unused).toBe(0);
    expect(exposureSplit(0, 1_000).grossPercent).toBe(0);
  });
});

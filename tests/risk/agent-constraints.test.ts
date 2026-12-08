import { describe, expect, it } from "vitest";
import { resolveRiskConstraints } from "@/lib/risk/agent-constraints";
import { DEFAULT_RISK_CONSTRAINTS } from "@/lib/risk/constraints";

describe("resolveRiskConstraints", () => {
  it("applies per-persona protective settings", () => {
    expect(resolveRiskConstraints("richard-dennis").protectiveStopAtr).toBe(2);
    expect(resolveRiskConstraints("jesse-livermore").protectiveStopAtr).toBe(3);
  });

  it("gives the four trend followers a 3×ATR trailing stop and leaves Jones and Simons without one", () => {
    for (const agentId of ["momentum-alpha", "richard-dennis", "richard-donchian", "jesse-livermore"]) {
      expect(resolveRiskConstraints(agentId).trailingStopAtr).toBe(3);
    }
    expect(resolveRiskConstraints("paul-tudor-jones").trailingStopAtr).toBe(0);
    expect(resolveRiskConstraints("jim-simons").trailingStopAtr).toBe(0);
  });

  it("turns the stretch filter on for every agent but not in the defaults the human trader uses", () => {
    expect(DEFAULT_RISK_CONSTRAINTS.stretchFilterPercent).toBe(0);
    expect(resolveRiskConstraints("jim-simons")).toEqual({ ...DEFAULT_RISK_CONSTRAINTS, stretchFilterPercent: 20 });
    expect(resolveRiskConstraints("paul-tudor-jones").stretchFilterPercent).toBe(20);
  });

  it("keeps default caps for other agents", () => {
    expect(resolveRiskConstraints("momentum-alpha").maxTradePercent).toBe(DEFAULT_RISK_CONSTRAINTS.maxTradePercent);
  });
});

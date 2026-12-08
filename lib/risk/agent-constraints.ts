import { DEFAULT_RISK_CONSTRAINTS, type RiskConstraints } from "@/lib/risk/constraints";

/**
 * Settings every agent shares on top of the defaults. The stretch filter (no new
 * short more than 20% below the 50-day average, no new long more than 20% above)
 * came from the Jun 2025 – Dec 2026 hourly backtest with 0.1% fees: the arena went
 * from 96k to 104k with lower drawdowns, while 15% (too tight) and 30% (too loose)
 * both did worse. Stretched moves are where the sharp reversals start.
 */
const AGENT_DEFAULTS: Partial<RiskConstraints> = {
  stretchFilterPercent: 20,
};

/**
 * Per-persona protective settings. Turtle uses the classic 2N stop and the
 * speculator a wider 3N (2-year hourly backtest, Nov 2024 – Nov 2026). The four
 * trend followers also trail a 3×ATR stop from the 20-day extreme: in the
 * Jun 2025 – Dec 2026 backtest and the Dec 2026 rebound stress test it kept
 * 800 to 2,300 USD more per agent when the market turned. Jones and Simons stay
 * without it: it cost Jones about 5,200 USD over the 18 months and did not help
 * Simons anywhere.
 */
const AGENT_CONSTRAINTS: Record<string, Partial<RiskConstraints>> = {
  "momentum-alpha": { trailingStopAtr: 3 },
  "richard-dennis": { protectiveStopAtr: 2, trailingStopAtr: 3 },
  "richard-donchian": { trailingStopAtr: 3 },
  "jesse-livermore": { protectiveStopAtr: 3, trailingStopAtr: 3 },
};

export function riskConstraintsForAgent(agentId: string): Partial<RiskConstraints> {
  return AGENT_CONSTRAINTS[agentId] ?? {};
}

export function resolveRiskConstraints(
  agentId: string,
  overrides?: Partial<RiskConstraints>
): RiskConstraints {
  return {
    ...DEFAULT_RISK_CONSTRAINTS,
    ...AGENT_DEFAULTS,
    ...riskConstraintsForAgent(agentId),
    ...overrides,
  };
}

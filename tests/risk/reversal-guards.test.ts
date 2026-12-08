import { describe, expect, it } from "vitest";
import { resolveRiskConstraints } from "@/lib/risk/agent-constraints";
import { DEFAULT_RISK_CONSTRAINTS } from "@/lib/risk/constraints";
import { evaluateRisk } from "@/lib/risk/evaluate";
import { computeTradingHeadroom } from "@/lib/risk/headroom";
import { planProtectiveExits, stopFor } from "@/lib/risk/protective-exits";
import type { AssetTrend, MarketSnapshot } from "@/lib/market/types";
import type { Position, TradeDecision } from "@/lib/paper/types";
import type { RiskPortfolioState, RiskPosition } from "@/lib/risk/types";

function trend(overrides: Partial<AssetTrend>): AssetTrend {
  return { source: "binance", asOfDay: "2026-12-07", ...overrides };
}

/** BTC 30% below its 50-day average (stretched drop), ETH 10% below, SOL 25% above (stretched rally). */
function snapshot(): MarketSnapshot {
  return {
    cycleId: "cycle-stretch",
    timestamp: "2026-12-08T10:00:00.000Z",
    assets: [
      { symbol: "BTC", price: 70_000, trend: trend({ sma50: 100_000, atr20: 5_000 }) },
      { symbol: "ETH", price: 1_800, trend: trend({ sma50: 2_000, atr20: 100 }) },
      { symbol: "SOL", price: 125, trend: trend({ sma50: 100, atr20: 6 }) },
    ],
    market: {},
  };
}

function decision(overrides: Partial<TradeDecision>): TradeDecision {
  return { action: "SHORT", symbol: "BTC", allocationPercent: 10, confidence: 70, timeHorizon: "SHORT", reasons: [], riskFactors: [], ...overrides };
}

function portfolio(positions: RiskPosition[] = []): RiskPortfolioState {
  return { cash: 10_000, equity: 10_000, drawdownPercent: 0, dayStartEquity: 10_000, positions };
}

const agent = resolveRiskConstraints("richard-dennis");

describe("stretch filter", () => {
  it("blocks a new short more than 20% below the 50-day average", () => {
    const result = evaluateRisk({ decision: decision({}), snapshot: snapshot(), portfolio: portfolio(), constraints: agent });

    expect(result.executable).toBe(false);
    expect(result.code).toBe("STRETCH_FILTER");
    expect(result.reason).toContain("30% below its 50-day average");
  });

  it("blocks topping up an open short too, but still allows a short inside the band", () => {
    const open: RiskPosition = { symbol: "BTC", quantity: -0.02, marketValue: -1_400, allocationPercent: -14 };
    const topUp = evaluateRisk({ decision: decision({}), snapshot: snapshot(), portfolio: portfolio([open]), constraints: agent });
    const eth = evaluateRisk({ decision: decision({ symbol: "ETH" }), snapshot: snapshot(), portfolio: portfolio(), constraints: agent });

    expect(topUp.code).toBe("STRETCH_FILTER");
    expect(eth.executable).toBe(true);
  });

  it("blocks a new long more than 20% above the 50-day average", () => {
    const result = evaluateRisk({ decision: decision({ action: "BUY", symbol: "SOL" }), snapshot: snapshot(), portfolio: portfolio(), constraints: agent });

    expect(result.code).toBe("STRETCH_FILTER");
  });

  it("never blocks covering a short", () => {
    const open: RiskPosition = { symbol: "BTC", quantity: -0.02, marketValue: -1_400, allocationPercent: -14 };
    const cover = evaluateRisk({ decision: decision({ action: "SELL", allocationPercent: 100 }), snapshot: snapshot(), portfolio: portfolio([open]), constraints: agent });

    expect(cover.executable).toBe(true);
  });

  it("is off in the default constraints the human trader uses", () => {
    expect(evaluateRisk({ decision: decision({}), snapshot: snapshot(), portfolio: portfolio() }).executable).toBe(true);
  });

  it("shows the same limit in the headroom the rule core reads", () => {
    const headroom = computeTradingHeadroom({ portfolio: portfolio(), symbols: ["BTC", "ETH"], constraints: agent, snapshot: snapshot() });

    expect(headroom.perSymbol.find((row) => row.symbol === "BTC")?.maxShortPercentOfEquity).toBe(0);
    expect(headroom.perSymbol.find((row) => row.symbol === "ETH")?.maxShortPercentOfEquity).toBeGreaterThan(0);
  });
});

function position(symbol: Position["symbol"], quantity: number, averageEntryPrice: number, price: number): Position {
  const marketValue = quantity * price;
  return { symbol, quantity, averageEntryPrice, currentPrice: price, marketValue, unrealizedPnl: (price - averageEntryPrice) * quantity, allocationPercent: (marketValue / 10_000) * 100 };
}

describe("trailing stop", () => {
  const trailing = { protectiveStopAtr: 2.5, trailingStopAtr: 3 };

  it("trails a profitable short from the 20-day low", () => {
    // Short from 65,844, 20-day low 40,833, ATR 3,907.5: trail 52,555.5, entry stop 75,612.75.
    const stop = stopFor({ averageEntryPrice: 65_844 }, false, 3_907.5, trend({ low20: 40_833 }), trailing);

    expect(stop).toEqual({ price: 52_555.5, trailing: true });
  });

  it("keeps the entry stop while the trailing level is still behind the entry", () => {
    // Fresh short from 50,000 with the 20-day low at 45,000: trail 56,000 is above the entry.
    const stop = stopFor({ averageEntryPrice: 50_000 }, false, 2_000, trend({ low20: 45_000 }), trailing);

    expect(stop).toEqual({ price: 55_000, trailing: false });
  });

  it("trails a profitable long from the 20-day high", () => {
    const stop = stopFor({ averageEntryPrice: 100 }, true, 5, trend({ high20: 140 }), trailing);

    expect(stop).toEqual({ price: 125, trailing: true });
  });

  it("closes the short when price crosses the trailing stop, only for agents that have it", () => {
    const snap: MarketSnapshot = {
      cycleId: "c",
      timestamp: "2026-12-12T10:00:00.000Z",
      assets: [{ symbol: "BTC", price: 53_000, trend: trend({ low20: 40_833, atr20: 3_907.5, sma50: 68_000 }) }],
      market: {},
    };
    const book = [position("BTC", -0.1, 65_844, 53_000)];
    const dennis = planProtectiveExits({ snapshot: snap, positions: book, constraints: resolveRiskConstraints("richard-dennis") });
    const jones = planProtectiveExits({ snapshot: snap, positions: book, constraints: resolveRiskConstraints("paul-tudor-jones") });

    expect(dennis).toEqual([expect.objectContaining({ kind: "STOP", decision: expect.objectContaining({ action: "SELL", allocationPercent: 100 }) })]);
    expect(dennis[0].reason).toContain("trailing stop at 52555.5");
    expect(jones).toEqual([]);
  });

  it("is off in the defaults", () => {
    expect(DEFAULT_RISK_CONSTRAINTS.trailingStopAtr).toBe(0);
  });
});

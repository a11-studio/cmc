import { isClosedQuantity } from "@/lib/paper/portfolio";
import type { Position, TradeDecision } from "@/lib/paper/types";
import type { AssetTrend, MarketSnapshot } from "@/lib/market/types";
import type { RiskConstraints } from "@/lib/risk/constraints";
import { findSnapshotAsset, trendRegime } from "@/lib/risk/trend";

export type ProtectiveExitKind = "STOP" | "TREND";

export type ProtectiveExitPlan = {
  kind: ProtectiveExitKind;
  reason: string;
  decision: TradeDecision;
};

const PERCENT_EPSILON = 1e-6;

function round(value: number, places = 2): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

function exitDecision(position: Position, allocationPercent: number, reason: string): TradeDecision {
  return {
    action: "SELL",
    symbol: position.symbol,
    allocationPercent: Math.min(100, round(allocationPercent, 4)),
    confidence: 100,
    timeHorizon: "SHORT",
    reasons: [reason],
    riskFactors: [],
  };
}

/**
 * The active stop for a position: the entry stop (protectiveStopAtr × ATR20 past the
 * average entry), tightened by the trailing stop (trailingStopAtr × ATR20 from the
 * 20-day low for a short, from the 20-day high for a long) once the trailing level is
 * on the profit side of the entry. A trailing level still behind the entry is ignored,
 * so a fresh trade keeps its full entry stop.
 */
export function stopFor(
  position: Pick<Position, "averageEntryPrice">,
  isLong: boolean,
  atr: number,
  trend: AssetTrend | undefined,
  constraints: Pick<RiskConstraints, "protectiveStopAtr" | "trailingStopAtr">
): { price: number; trailing: boolean } | undefined {
  const entry = position.averageEntryPrice;
  let stop =
    constraints.protectiveStopAtr > 0
      ? { price: isLong ? entry - constraints.protectiveStopAtr * atr : entry + constraints.protectiveStopAtr * atr, trailing: false }
      : undefined;
  const extreme = isLong ? trend?.high20 : trend?.low20;

  if (constraints.trailingStopAtr > 0 && extreme != null && extreme > 0) {
    const trail = isLong ? extreme - constraints.trailingStopAtr * atr : extreme + constraints.trailingStopAtr * atr;
    const locksProfit = isLong ? trail > entry : trail < entry;
    const tighter = !stop || (isLong ? trail > stop.price : trail < stop.price);

    if (locksProfit && tighter) {
      stop = { price: trail, trailing: true };
    }
  }

  return stop;
}

/**
 * Deterministic exits the Risk Engine applies before the agent decides.
 *
 * The agents propose stop-losses but nothing ever executed them, and in the
 * Sep–Nov 2026 arena they kept 33–47% net long through every drop. Running the
 * same trades with these two rules turned each agent's result 2–4 points better.
 *
 * - STOP: price moved protectiveStopAtr × ATR20 against the average entry → close fully.
 *   With trailingStopAtr the stop also trails the 20-day extreme (see stopFor).
 * - TREND: position sits on the wrong side of the trend-filter SMA → trim to
 *   trendExitMaxAllocationPercent of equity (0 closes it).
 *
 * Exits are SELLs (SELL on a short covers it), so they only ever reduce risk.
 */
export function planProtectiveExits(input: {
  snapshot: MarketSnapshot;
  positions: readonly Position[];
  constraints: RiskConstraints;
}): ProtectiveExitPlan[] {
  const { snapshot, positions, constraints } = input;
  const plans: ProtectiveExitPlan[] = [];

  for (const position of positions) {
    if (isClosedQuantity(position.quantity)) {
      continue;
    }

    const asset = findSnapshotAsset(snapshot, position.symbol);
    const price = asset?.price;

    if (!asset || !(price && price > 0)) {
      continue;
    }

    const isLong = position.quantity > 0;
    const side = isLong ? "long" : "short";
    const atr = asset.trend?.atr20;

    const stop = atr && atr > 0 && position.averageEntryPrice > 0 ? stopFor(position, isLong, atr, asset.trend, constraints) : undefined;

    if (stop && (isLong ? price <= stop.price : price >= stop.price)) {
      const what = stop.trailing
        ? `trailing stop at ${round(stop.price, 4)} (${constraints.trailingStopAtr}×ATR20 from the 20-day ${isLong ? "high" : "low"})`
        : `${constraints.protectiveStopAtr}×ATR20 stop at ${round(stop.price, 4)}`;
      plans.push({
        kind: "STOP",
        reason: `Protective stop: ${position.symbol} ${side} from ${round(position.averageEntryPrice, 4)} hit ${what} (price ${round(price, 4)}).`,
        decision: exitDecision(position, 100, `${stop.trailing ? "Trailing" : "Protective"} stop hit at ${round(stop.price, 4)}`),
      });
      continue;
    }

    const regime = trendRegime(snapshot, position.symbol, constraints.trendFilterSma);
    const againstTrend = (isLong && regime === "DOWN") || (!isLong && regime === "UP");

    if (!againstTrend) {
      continue;
    }

    const allocation = Math.abs(position.allocationPercent);
    const keep = Math.max(0, constraints.trendExitMaxAllocationPercent);

    if (allocation <= keep + PERCENT_EPSILON) {
      continue;
    }

    const closePercent = keep > 0 ? ((allocation - keep) / allocation) * 100 : 100;
    const where = regime === "DOWN" ? "below" : "above";
    const target = keep > 0 ? `trimmed to ${keep}% of equity` : "closed";

    plans.push({
      kind: "TREND",
      reason: `Trend exit: ${position.symbol} ${side} is ${where} its ${constraints.trendFilterSma}-day average; ${target}.`,
      decision: exitDecision(position, closePercent, `${position.symbol} ${where} ${constraints.trendFilterSma}-day average`),
    });
  }

  return plans;
}

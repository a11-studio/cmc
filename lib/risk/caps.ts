import type { RiskConstraints } from "@/lib/risk/constraints";
import { trendFilterDetail, type TrendRegime } from "@/lib/risk/trend";
import type { RiskCheckCode } from "@/lib/risk/types";

/** An upper bound on allocationPercent, plus the check it maps to when it binds. */
export type AllocationCap = {
  code: RiskCheckCode;
  max: number;
  detail: string;
};

export function roundReasonPercent(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

/**
 * Caps on a BUY or SHORT. Shared by the risk engine and by the headroom the
 * agent is shown before it decides, so both read the same limits.
 */
export function openingAllocationCaps(input: {
  action: "BUY" | "SHORT";
  symbol: string;
  cashPercent: number;
  signedAllocationPercent: number;
  constraints: RiskConstraints;
  /** Trend regime for the symbol under constraints.trendFilterSma; undefined means no filter. */
  trendRegime?: TrendRegime;
  /** Current drawdown from peak equity, in percent. */
  drawdownPercent?: number;
  /** Sum of |allocationPercent| over open positions. */
  grossExposurePercent?: number;
  /** Live price vs its 50-day average, in percent; undefined means no stretch filter. */
  stretchPercent?: number;
}): AllocationCap[] {
  const { action, symbol, cashPercent, signedAllocationPercent, constraints, trendRegime } = input;

  const maxByPosition =
    action === "SHORT"
      ? constraints.maxPositionPercent + signedAllocationPercent
      : constraints.maxPositionPercent - signedAllocationPercent;

  const caps: AllocationCap[] = [
    {
      code: "MAX_TRADE_EXCEEDED",
      max: constraints.maxTradePercent,
      detail: `Max trade is ${constraints.maxTradePercent}% of equity`,
    },
    {
      code: "MAX_POSITION_EXCEEDED",
      max: maxByPosition,
      detail: `Remaining position room in ${symbol} is ${roundReasonPercent(Math.max(0, maxByPosition))}%`,
    },
  ];

  if (action === "BUY") {
    if (constraints.minCashPercent > 0) {
      caps.push({
        code: "MIN_CASH_BREACH",
        max: cashPercent - constraints.minCashPercent,
        detail: `Spending more would drop cash below ${constraints.minCashPercent}%`,
      });
    }

    caps.push({
      code: "LEVERAGE_FORBIDDEN",
      max: cashPercent,
      detail: "Spending more than cash would require leverage",
    });
  }

  {
    // The part of the trade that closes the opposite side is not new exposure.
    const reducing = action === "BUY" ? Math.max(0, -signedAllocationPercent) : Math.max(0, signedAllocationPercent);
    caps.push({
      code: "LEVERAGE_FORBIDDEN",
      max: reducing + Math.max(0, constraints.maxGrossExposurePercent - (input.grossExposurePercent ?? 0)),
      detail: `Gross exposure is capped at ${constraints.maxGrossExposurePercent}% of equity`,
    });
  }

  if ((input.drawdownPercent ?? 0) >= constraints.maxDrawdownPercent - 1e-8) {
    // The part of the trade that closes the opposite side is not new exposure.
    const reducing = action === "BUY" ? Math.max(0, -signedAllocationPercent) : Math.max(0, signedAllocationPercent);
    const room = Math.max(0, constraints.drawdownExposureCapPercent - (input.grossExposurePercent ?? 0));

    caps.push({
      code: "DRAWDOWN_LIMIT",
      max: reducing + room,
      detail: `Drawdown ${roundReasonPercent(input.drawdownPercent ?? 0)}% is past ${constraints.maxDrawdownPercent}%: gross exposure capped at ${constraints.drawdownExposureCapPercent}% of equity`,
    });
  }

  // Too far from the 50-day average only the risk-reducing part survives: no new short
  // into a stretched drop, no new long into a stretched rally.
  const stretch = input.stretchPercent;
  const stretchLimit = constraints.stretchFilterPercent;

  if (stretchLimit > 0 && stretch != null) {
    if (action === "SHORT" && stretch < -stretchLimit) {
      caps.push({
        code: "STRETCH_FILTER",
        max: Math.max(0, signedAllocationPercent),
        detail: `${symbol} is ${roundReasonPercent(Math.round(Math.abs(stretch) * 10) / 10)}% below its 50-day average (over ${stretchLimit}%): no new short exposure`,
      });
    } else if (action === "BUY" && stretch > stretchLimit) {
      caps.push({
        code: "STRETCH_FILTER",
        max: Math.max(0, -signedAllocationPercent),
        detail: `${symbol} is ${roundReasonPercent(Math.round(stretch * 10) / 10)}% above its 50-day average (over ${stretchLimit}%): no new long exposure`,
      });
    }
  }

  // Against the trend only the risk-reducing part survives: a BUY may still cover a
  // short and a SHORT may still trim a long, but neither may open the other side.
  if (action === "BUY" && trendRegime === "DOWN") {
    caps.push({
      code: "TREND_FILTER",
      max: Math.max(0, -signedAllocationPercent),
      detail: trendFilterDetail(symbol, trendRegime, constraints.trendFilterSma),
    });
  }

  if (action === "SHORT" && trendRegime === "UP") {
    caps.push({
      code: "TREND_FILTER",
      max: Math.max(0, signedAllocationPercent),
      detail: trendFilterDetail(symbol, trendRegime, constraints.trendFilterSma),
    });
  }

  return caps;
}

/** Caps on a SELL, expressed as a percent of the existing position. */
export function closingAllocationCaps(input: {
  marketValue: number;
  equity: number;
  constraints: RiskConstraints;
}): AllocationCap[] {
  const { marketValue, equity, constraints } = input;
  const maxTradeNotional = (constraints.maxTradePercent / 100) * equity;

  return [
    {
      code: "MAX_TRADE_EXCEEDED",
      max: marketValue <= 0 ? 0 : (maxTradeNotional / marketValue) * 100,
      detail: `Max trade is ${constraints.maxTradePercent}% of equity`,
    },
    {
      code: "SHORTING_FORBIDDEN",
      max: 100,
      detail: "Cannot sell more than 100% of the position",
    },
  ];
}

/** The tightest cap in the list, floored at zero. */
export function tightestCap(caps: readonly AllocationCap[]): number {
  return caps.reduce((limit, cap) => Math.max(0, Math.min(limit, cap.max)), Number.POSITIVE_INFINITY);
}

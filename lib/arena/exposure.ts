export type ExposureSide = "flat" | "long" | "short" | "both";

export type ExposureSplit = {
  /** Gross exposure in USD: long value plus absolute short value. */
  gross: number;
  grossPercent: number;
  longPercent: number;
  shortPercent: number;
  side: ExposureSide;
  /** Equity that backs no open position. Never above equity, unlike ledger cash with shorts. */
  unused: number;
  unusedPercent: number;
};

const FLAT_USD = 0.005;

/**
 * Splits an agent's equity into exposure and unused capital, all as a share of equity.
 * Ledger cash is the wrong base for a short book: shorting adds the sale proceeds to
 * cash, so a fully deployed short book reads as two thirds cash.
 */
export function exposureSplit(equity: number, gross: number, shortExposure = 0): ExposureSplit {
  const short = Math.min(Math.max(0, shortExposure), Math.max(0, gross));
  const long = Math.max(0, gross - short);
  const percent = (value: number) => (equity > 0 ? (value / equity) * 100 : 0);
  const unused = Math.max(0, equity - Math.max(0, gross));
  const side: ExposureSide =
    long < FLAT_USD && short < FLAT_USD ? "flat" : short < FLAT_USD ? "long" : long < FLAT_USD ? "short" : "both";

  return {
    gross: Math.max(0, gross),
    grossPercent: percent(Math.max(0, gross)),
    longPercent: percent(long),
    shortPercent: percent(short),
    side,
    unused,
    unusedPercent: percent(unused),
  };
}

export function exposureSideLabel(split: ExposureSplit): string {
  if (split.side === "flat") {
    return "flat";
  }

  if (split.side === "both") {
    return `L ${split.longPercent.toFixed(0)}% · S ${split.shortPercent.toFixed(0)}%`;
  }

  return `${split.grossPercent.toFixed(0)}% ${split.side}`;
}

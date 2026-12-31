/**
 * Decimal-safe helpers.
 *
 * Token quantities are integers in their smallest unit. USD prices are decimal
 * strings. All valuation maths is performed with BigInt so floating point
 * rounding never changes a wallet's classification.
 */

const MICRO = 1_000_000n;

export interface DecimalParts {
  int: bigint;
  scale: number;
}

/** Parse a decimal string (including scientific notation) into an integer + scale. */
export function parseDecimalParts(value: string | number | null | undefined): DecimalParts {
  if (value === null || value === undefined || value === "") return { int: 0n, scale: 0 };
  const raw = String(value).trim();
  const match = /^(-?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(raw);
  if (!match) return { int: 0n, scale: 0 };
  const [, sign, whole = "", frac = "", expStr = ""] = match;
  let digits = `${whole}${frac}`.replace(/^0+(?=\d)/, "");
  if (digits === "") digits = "0";
  let scale = frac.length - Number(expStr || 0);
  let int = BigInt(digits);
  if (scale < 0) {
    int *= 10n ** BigInt(-scale);
    scale = 0;
  }
  if (sign === "-") int = -int;
  return { int, scale };
}

/**
 * Multiply a raw token amount by a USD price, returning integer micro-USD
 * (1 micro-USD = 0.000001 USD), rounded half-up.
 */
export function rawTimesPriceToMicro(
  raw: bigint,
  decimals: number,
  price: string | number | null | undefined,
): bigint {
  if (raw === 0n) return 0n;
  const p = parseDecimalParts(price);
  if (p.int === 0n) return 0n;
  const numerator = raw * p.int;
  const exponent = decimals + p.scale - 6;
  if (exponent <= 0) {
    return numerator * 10n ** BigInt(-exponent);
  }
  const denominator = 10n ** BigInt(exponent);
  const negative = numerator < 0n;
  const abs = negative ? -numerator : numerator;
  const rounded = (abs + denominator / 2n) / denominator;
  return negative ? -rounded : rounded;
}

export function microToNumber(micro: bigint): number {
  return Number(micro) / 1_000_000;
}

export function numberToMicro(value: number): bigint {
  if (!Number.isFinite(value)) return 0n;
  return rawTimesPriceToMicro(BigInt(Math.round(Math.abs(value) * 1_000_000)), 6, 1);
}

export function sumMicro(values: Iterable<bigint>): bigint {
  let total = 0n;
  for (const value of values) total += value;
  return total;
}

/** Convert a raw integer amount into a trimmed decimal string. */
export function rawToDecimal(
  raw: bigint | string | number,
  decimals: number,
  maxFractionDigits = 8,
): string {
  const value = typeof raw === "bigint" ? raw : BigInt(String(raw));
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const safeDecimals = Math.max(0, Math.min(decimals, 36));
  const base = 10n ** BigInt(safeDecimals);
  let whole = abs / base;
  let frac = abs % base;
  let fracStr = frac.toString().padStart(safeDecimals, "0");
  const keep = Math.max(0, Math.min(maxFractionDigits, safeDecimals));
  if (keep < safeDecimals) {
    const divisor = 10n ** BigInt(safeDecimals - keep);
    const rounded = (frac + divisor / 2n) / divisor;
    if (rounded >= 10n ** BigInt(keep)) {
      whole += 1n;
      fracStr = "0".repeat(keep);
    } else {
      fracStr = rounded.toString().padStart(keep, "0");
    }
  }
  fracStr = fracStr.replace(/0+$/, "");
  const sign = negative ? "-" : "";
  return `${sign}${whole.toString()}${fracStr ? `.${fracStr}` : ""}`;
}

/** Parse a human decimal string into a raw integer amount. */
export function decimalToRaw(value: string | number, decimals: number): bigint {
  const { int, scale } = parseDecimalParts(value);
  const shift = decimals - scale;
  if (shift >= 0) return int * 10n ** BigInt(shift);
  return int / 10n ** BigInt(-shift);
}

export function percentOf(part: bigint, total: bigint): number {
  if (total <= 0n) return 0;
  return Number((part * 10000n) / total) / 100;
}

const usdFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const usdPreciseFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 8,
});

export function formatUsd(
  value: string | number | bigint | null | undefined,
  opts: { compact?: boolean } = {},
): string {
  if (value === null || value === undefined || value === "") return "—";
  let num: number;
  if (typeof value === "bigint") num = microToNumber(value);
  else num = Number(value);
  if (!Number.isFinite(num)) return "—";
  if (opts.compact && Math.abs(num) >= 1_000_000) {
    return `$${(num / 1_000_000).toFixed(2)}M`;
  }
  if (Math.abs(num) < 1 && num !== 0) return usdPreciseFormatter.format(num);
  return usdFormatter.format(num);
}

export function formatQuantity(value: string | number | null | undefined, maxFractionDigits = 6): string {
  if (value === null || value === undefined || value === "") return "—";
  const num = Number(value);
  if (!Number.isFinite(num)) return String(value);
  if (num === 0) return "0";
  if (Math.abs(num) >= 1_000_000) return num.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return num.toLocaleString("en-US", { maximumFractionDigits: maxFractionDigits });
}

export function formatNumber(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const num = Number(value);
  if (!Number.isFinite(num)) return String(value);
  return num.toLocaleString("en-US");
}

export function formatPercent(value: number | string | null | undefined, digits = 1): string {
  if (value === null || value === undefined || value === "") return "—";
  const num = Number(value);
  if (!Number.isFinite(num)) return "—";
  return `${num.toFixed(digits)}%`;
}

/** Deterministic UTC formatting: the server and the browser must render identical text. */
export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return "\u2014";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "\u2014";
  const iso = date.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

export function formatTime(value: string | Date | null | undefined): string {
  if (!value) return "\u2014";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "\u2014";
  return `${date.toISOString().slice(11, 16)} UTC`;
}

export function timeAgo(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const seconds = Math.floor((Date.now() - date.getTime()) / 1000);
  if (seconds < 0) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

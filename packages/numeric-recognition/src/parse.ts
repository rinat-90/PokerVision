// Exact amount parsing. Integer arithmetic only: an amount is a whole number
// of minor units (chips, or cents) and never passes through a float.
import type { AmountFormat } from "./profile";

export type Amount = {
  /** Whole minor units: chips for "chips", cents for "cents". */
  minorUnits: number;
  /** Decimal places of the written amount (0 chips, 2 cents). */
  scale: 0 | 2;
  format: AmountFormat;
  /** The text as read, e.g. "$1,234.56". */
  text: string;
};

export type ParseResult = { ok: true; amount: Amount } | { ok: false; reason: "invalidFormat" | "tooLarge" };

const PATTERNS: Record<AmountFormat, RegExp> = {
  chips: /^(0|[1-9]\d{0,2}(,\d{3})*)$/,
  cents: /^\$(0|[1-9]\d{0,2}(,\d{3})*)\.\d{2}$/,
};

/**
 * Parses an amount in one of the allowed formats. Separators must be exactly
 * where the format puts them ("1,234", "$12.34"); anything else is rejected
 * rather than repaired.
 */
export function parseAmount(text: string, formats: readonly AmountFormat[]): ParseResult {
  for (const format of formats) {
    if (!PATTERNS[format].test(text)) continue;
    let v = 0;
    for (const ch of text) {
      if (ch < "0" || ch > "9") continue;
      v = v * 10 + (ch.charCodeAt(0) - 48);
      if (!Number.isSafeInteger(v)) return { ok: false, reason: "tooLarge" };
    }
    return { ok: true, amount: { minorUnits: v, scale: format === "cents" ? 2 : 0, format, text } };
  }
  return { ok: false, reason: "invalidFormat" };
}

/** Writes an amount back in its format, for display ("1,234" or "$12.34"). */
export function formatAmount(a: Pick<Amount, "minorUnits" | "format">): string {
  const group = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (a.format === "chips") return group(a.minorUnits);
  const cents = a.minorUnits % 100;
  return `$${group((a.minorUnits - cents) / 100)}.${cents < 10 ? "0" : ""}${cents}`;
}

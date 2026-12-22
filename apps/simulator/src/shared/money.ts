// How amounts are written on the table. Integer arithmetic only: amounts are
// whole chips, or whole cents in the "cents" format.
import type { VisibleState } from "@poker-vision/sim-core";

export type MoneyFormat = "chips" | "cents";
export const MONEY_FORMATS: readonly MoneyFormat[] = ["chips", "cents"];

function groupThousands(n: number): string {
  const digits = String(n);
  let out = "";
  for (let i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 === 0) out += ",";
    out += digits[i];
  }
  return out;
}

/** 12345 -> "12,345" (chips) or "$123.45" (cents). */
export function formatAmount(amount: number, format: MoneyFormat): string {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error(`Bad amount ${amount}`);
  if (format === "chips") return groupThousands(amount);
  const whole = Math.floor(amount / 100);
  const cents = amount % 100;
  return `$${groupThousands(whole)}.${cents < 10 ? "0" : ""}${cents}`;
}

export type NumberFieldKind = "pot" | "stack" | "bet";

/** One amount shown on the table. `amount` is null for non-numeric text ("All-in"). */
export type NumberField = { field: string; kind: NumberFieldKind; text: string; amount: number | null };

/**
 * Every amount field the renderer draws for a state, with its exact text.
 * Field ids: pot-total, pot-main, pot-side-<n>, seat-<n>-stack, seat-<n>-bet.
 */
export function numberFields(state: VisibleState, format: MoneyFormat): NumberField[] {
  const out: NumberField[] = [];
  const pots = state.pots.length === 0 ? [0] : state.pots;
  pots.forEach((p, i) => out.push({ field: i === 0 ? "pot-main" : `pot-side-${i}`, kind: "pot", text: formatAmount(p, format), amount: p }));
  out.push({ field: "pot-total", kind: "pot", text: formatAmount(state.totalPot, format), amount: state.totalPot });
  for (const s of state.seats) {
    if (!s) continue;
    if (s.allIn && s.stack === 0) out.push({ field: `seat-${s.seat}-stack`, kind: "stack", text: "All-in", amount: null });
    else out.push({ field: `seat-${s.seat}-stack`, kind: "stack", text: formatAmount(s.stack, format), amount: s.stack });
    if (s.bet > 0) out.push({ field: `seat-${s.seat}-bet`, kind: "bet", text: formatAmount(s.bet, format), amount: s.bet });
  }
  return out;
}

/** Text before the amount on the pot line. */
export function potLabel(field: string, sidePots: number): string {
  if (field === "pot-total") return "Total pot: ";
  if (field === "pot-main") return sidePots > 0 ? "Main pot: " : "Pot: ";
  return `Side pot ${field.slice("pot-side-".length)}: `;
}

/** An occluder over (or next to) an amount, placed by the renderer from the measured text. */
export type NumberOcclusionMode = "all" | "left" | "right" | "near";
export type NumberOcclusion = { field: string; mode: NumberOcclusionMode };

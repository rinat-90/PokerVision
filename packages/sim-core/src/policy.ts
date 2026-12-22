// Seeded, scripted action choice for generated hands. It is not a strategy:
// it only has to produce varied, legal action sequences that reach every
// street often enough to exercise recognition.
import type { Rng } from "./prng.js";
import type { ActionInput, LegalActions } from "./types.js";

export type PolicyContext = { legal: LegalActions; pot: number; bigBlind: number; street: string };

function roundTo(value: number, unit: number) {
  return Math.max(unit, Math.round(value / unit) * unit);
}

export function chooseAction(ctx: PolicyContext, rng: Rng): ActionInput {
  const { legal, pot, bigBlind } = ctx;
  const unit = Math.max(1, Math.floor(bigBlind / 2));
  const r = rng.next();
  const sized = (fraction: number): number => {
    // Bets: a fraction of the pot. Raises: the minimum raise plus a fraction of the pot.
    const target = legal.canBet ? roundTo(pot * fraction, unit) : legal.minTo + roundTo(pot * fraction * 0.5, unit);
    return Math.min(legal.maxTo, Math.max(legal.minTo, target));
  };
  const fractions = [0.33, 0.5, 0.75, 1];
  const fraction = fractions[rng.int(fractions.length)] as number;

  if (legal.canCheck) {
    if (legal.canBet && r < 0.3) return { type: "bet", to: sized(fraction) };
    if (legal.canRaise && r < 0.25) return { type: "raise", to: sized(fraction) }; // big blind option
    if ((legal.canBet || legal.canRaise) && r > 0.985) return { type: "allin" };
    return { type: "check" };
  }
  // Facing a bet.
  // Fold more often against bigger bets, so all-in confrontations stay occasional.
  const pressure = Math.min(1, legal.toCall / Math.max(1, pot));
  if (r < 0.35 + 0.35 * pressure) return { type: "fold" };
  if (legal.canRaise && r > 0.992) return { type: "allin" };
  if (legal.canRaise && r > 0.9) return { type: "raise", to: Math.max(legal.minTo, sized(fraction)) };
  return { type: "call" };
}

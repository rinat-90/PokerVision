// Scripted scenarios with hand-written expected results. The expected values in
// scenarios/*.json are worked out by hand from the rules, not produced by the
// simulator, so a test failure means the simulator (or the expectation) is wrong.
import { cardsCode } from "./cards.js";
import type { Hand } from "./hand.js";
import { parseScriptLine, playScripted } from "./simulate.js";
import { SEAT_COUNT, type HandSetup, type Street } from "./types.js";

export type ScenarioFile = {
  id: string;
  title: string;
  covers: string[];
  smallBlind: number;
  bigBlind: number;
  /** 1-based seat -> [name, stack]; missing seats are empty. */
  seats: Record<string, [string, number]>;
  button: number;
  hero: number;
  hole: Record<string, string>;
  board?: string;
  /** "s3 raise 300" lines, 1-based seats. */
  actions: string[];
  expected: {
    endStreet: Street;
    showdown: boolean;
    /** Board visible at the end. */
    board: string;
    uncalled: { seat: number; amount: number }[];
    pots: { amount: number; eligible: number[]; winners: number[] }[];
    /** 1-based seat -> chips won. */
    payouts: Record<string, number>;
    /** 1-based seat -> final stack. */
    finalStacks: Record<string, number>;
    /** Expected action labels in order, as shown on the table. */
    labels?: string[];
  };
};

export function scenarioSetup(s: ScenarioFile, seed = 1): HandSetup {
  const seats = Array.from({ length: SEAT_COUNT }, (_, i) => {
    const entry = s.seats[String(i + 1)];
    return entry ? { name: entry[0], stack: entry[1] } : null;
  });
  const hole: Record<number, string> = {};
  for (const [k, v] of Object.entries(s.hole)) hole[Number(k) - 1] = v;
  return {
    handId: s.id,
    seats,
    button: s.button - 1,
    smallBlind: s.smallBlind,
    bigBlind: s.bigBlind,
    heroSeat: s.hero - 1,
    seed,
    fixedCards: s.board ? { hole, board: s.board } : { hole },
  };
}

export function playScenario(s: ScenarioFile): Hand {
  return playScripted(scenarioSetup(s), s.actions.map(parseScriptLine));
}

/** Simulator result in the same shape as `expected`, for comparison. */
export function scenarioActual(hand: Hand): ScenarioFile["expected"] {
  const r = hand.getResult();
  const oneBased = (rec: Record<number, number>) => Object.fromEntries(Object.entries(rec).map(([k, v]) => [String(Number(k) + 1), v]));
  return {
    endStreet: r.endStreet,
    showdown: r.showdown,
    board: cardsCode(r.board),
    uncalled: r.uncalled.map((u) => ({ seat: u.seat + 1, amount: u.amount })),
    pots: r.pots.map((p) => ({ amount: p.amount, eligible: p.eligible.map((e) => e + 1).sort(), winners: p.winners.map((w) => w + 1).sort() })),
    payouts: oneBased(r.payouts),
    finalStacks: oneBased(r.finalStacks),
    labels: hand.actions.map((a) => a.label),
  };
}

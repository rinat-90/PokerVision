import { Hand } from "./hand.js";
import { chooseAction } from "./policy.js";
import { createRng, deriveSeed } from "./prng.js";
import { SEAT_COUNT, type ActionInput, type HandSetup, type SeatConfig } from "./types.js";

export const DEFAULT_NAMES = ["Hero", "Marlow", "Juniper", "Okafor", "Sasha", "Delgado", "Wren", "Tobias", "Ingrid", "Kenji", "Priya", "Lucas"];

export type TableConfig = {
  seed: number;
  hands: number;
  smallBlind: number;
  bigBlind: number;
  /** One stack for all seats, or one per seat. */
  startingStacks: number | number[];
  heroSeat: number;
  /** Button seat for the first hand; it moves one seat clockwise per hand. */
  firstButton: number;
  names?: string[];
};

export const DEFAULT_TABLE: TableConfig = {
  seed: 1,
  hands: 1,
  smallBlind: 50,
  bigBlind: 100,
  startingStacks: 10_000,
  heroSeat: 0,
  firstButton: 3,
};

/** Builds the setup for hand `index` of a seeded run. Stacks reset each hand. */
export function generatedSetup(config: TableConfig, index: number): HandSetup {
  const rng = createRng(deriveSeed(config.seed, 1_000_000 + index));
  const names = config.names ?? pickNames(createRng(config.seed));
  const seats: SeatConfig[] = Array.from({ length: SEAT_COUNT }, (_, i) => {
    const stack = Array.isArray(config.startingStacks) ? (config.startingStacks[i] ?? 10_000) : config.startingStacks;
    return { name: names[i] ?? `Player ${i + 1}`, stack };
  });
  void rng;
  return {
    handId: `s${config.seed}-h${index + 1}`,
    seats,
    button: (config.firstButton + index) % SEAT_COUNT,
    smallBlind: config.smallBlind,
    bigBlind: config.bigBlind,
    heroSeat: config.heroSeat,
    seed: deriveSeed(config.seed, index),
  };
}

function pickNames(rng: ReturnType<typeof createRng>): string[] {
  const pool = DEFAULT_NAMES.slice(1);
  const out = ["Hero"];
  while (out.length < SEAT_COUNT) out.push(pool.splice(rng.int(pool.length), 1)[0] as string);
  return out;
}

/** Plays one hand with the seeded policy. */
export function playGenerated(setup: HandSetup): Hand {
  const hand = new Hand(setup);
  const rng = createRng(deriveSeed(setup.seed, 77));
  let guard = 0;
  while (!hand.isComplete) {
    if (++guard > 500) throw new Error(`Hand ${setup.handId} did not finish`);
    const legal = hand.legalActions();
    const last = hand.events.at(-1);
    const pot = last?.visible.totalPot ?? 0;
    hand.act(chooseAction({ legal, pot, bigBlind: setup.bigBlind, street: hand.currentStreet }, rng));
  }
  return hand;
}

/** Plays one hand from a fixed action script. Every action is checked against the rules. */
export function playScripted(setup: HandSetup, script: ScriptedAction[]): Hand {
  const hand = new Hand(setup);
  script.forEach((step, i) => {
    if (hand.isComplete) throw new Error(`Script step ${i + 1} (${JSON.stringify(step)}): the hand is already complete`);
    if (hand.currentSeat !== step.seat)
      throw new Error(`Script step ${i + 1}: expected seat ${step.seat + 1} to act, but it is seat ${(hand.currentSeat ?? -1) + 1}'s turn`);
    try {
      hand.act(step.action);
    } catch (error) {
      throw new Error(`Script step ${i + 1}: ${(error as Error).message}`);
    }
  });
  if (!hand.isComplete) throw new Error(`Script ended but the hand is not complete (seat ${(hand.currentSeat ?? -1) + 1} to act)`);
  return hand;
}

export type ScriptedAction = { seat: number; action: ActionInput };

/** Parses "s3 raise 300", "s1 call", "s2 allin" (seats are 1-based in scripts). */
export function parseScriptLine(line: string): ScriptedAction {
  const m = /^s([1-6])\s+(fold|check|call|bet|raise|allin)(?:\s+(\d+))?$/i.exec(line.trim());
  if (!m) throw new Error(`Bad script line: "${line}"`);
  const seat = Number(m[1]) - 1;
  const type = (m[2] as string).toLowerCase();
  const amount = m[3] === undefined ? undefined : Number(m[3]);
  if ((type === "bet" || type === "raise") !== (amount !== undefined)) throw new Error(`Bad amount in script line: "${line}"`);
  const action: ActionInput =
    type === "bet" ? { type: "bet", to: amount as number } : type === "raise" ? { type: "raise", to: amount as number } : ({ type } as ActionInput);
  return { seat, action };
}

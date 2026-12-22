import type { Card } from "@poker-vision/poker-engine";

export const SEAT_COUNT = 6;

export type Street = "preflop" | "flop" | "turn" | "river";

export type SeatConfig = { name: string; stack: number };

export type HandSetup = {
  handId: string;
  /** Exactly 6 entries; null is an empty seat. Seat index 0 is "Seat 1". */
  seats: (SeatConfig | null)[];
  /** Seat index of the dealer button. Must be occupied. */
  button: number;
  smallBlind: number;
  bigBlind: number;
  /** Seat whose hole cards are shown face up (the recording player's seat). */
  heroSeat: number;
  /** Seed for shuffling the cards that are not fixed below. */
  seed: number;
  /** Optional fixed cards, for scripted scenarios. */
  fixedCards?: { hole?: Record<number, string>; board?: string };
};

/** What a player asks to do. `to` is the total street commitment for bet/raise. */
export type ActionInput =
  | { type: "fold" }
  | { type: "check" }
  | { type: "call" }
  | { type: "bet"; to: number }
  | { type: "raise"; to: number }
  | { type: "allin" };

export type ActionType = "fold" | "check" | "call" | "bet" | "raise";

/** An action as it happened. */
export type ActionRecord = {
  street: Street;
  seat: number;
  type: ActionType;
  /** Chips put in by this action. */
  added: number;
  /** Player's total commitment on this street after the action. */
  to: number;
  allIn: boolean;
  /** Label as shown on the table, e.g. "Raise to 300". */
  label: string;
};

export type LegalActions = {
  seat: number;
  toCall: number;
  canFold: boolean;
  canCheck: boolean;
  /** Chips a call would add (may be less than toCall when all-in). 0 if no call. */
  callAmount: number;
  canBet: boolean;
  canRaise: boolean;
  /** Minimum and maximum `to` for a bet or raise (max is all-in). */
  minTo: number;
  maxTo: number;
};

export type PotResult = {
  amount: number;
  /** Seat indexes that could win this pot. */
  eligible: number[];
  winners: number[];
  /** Chips won by each winner (odd chips go to the first winner left of the button). */
  shares: Record<number, number>;
};

export type HandResult = {
  endStreet: Street;
  showdown: boolean;
  board: Card[];
  uncalled: { seat: number; amount: number; street: Street }[];
  pots: PotResult[];
  /** Total won per seat. */
  payouts: Record<number, number>;
  startStacks: Record<number, number>;
  finalStacks: Record<number, number>;
  /** Hand names at showdown, per seat that showed. */
  shownHands: Record<number, string>;
};

// ---- Visible state: what the table shows. This is what the renderer draws. ----

export type VisibleCard = { rank: Card["rank"]; suit: Card["suit"] } | "back";

export type VisibleSeat = {
  seat: number;
  name: string;
  stack: number;
  /** Chips in front of the player on this street. */
  bet: number;
  /** null: no cards (empty seat, folded, not dealt). */
  cards: [VisibleCard, VisibleCard] | null;
  folded: boolean;
  allIn: boolean;
  acting: boolean;
  /** Label shown above the seat, e.g. "Call 100", "Fold", "SB 50", "Wins 1,450". */
  label: string | null;
  /** Hand name shown at showdown. */
  handName: string | null;
  winner: boolean;
};

export type VisibleState = {
  handId: string;
  smallBlind: number;
  bigBlind: number;
  street: Street | "showdown" | "complete";
  button: number;
  heroSeat: number;
  board: Card[];
  /** Collected pots: [main, side1, side2...]. Bets on the current street are not included. */
  pots: number[];
  /** Collected pots plus all current bets. */
  totalPot: number;
  /** Six entries; null for an empty seat. */
  seats: (VisibleSeat | null)[];
};

export type TableEventType =
  | "handStart"
  | "blinds"
  | "deal"
  | "action"
  | "collect"
  | "board"
  | "showdown"
  | "payout";

/** One visual state change of the table, with the full hidden information. */
export type TableEvent = {
  type: TableEventType;
  /** The action that caused this state, for "action" events. */
  action?: ActionRecord;
  /** Short description, e.g. "Seat 3 raises to 300". */
  description: string;
  visible: VisibleState;
  /** All hole cards, including those not visible. Only for ground truth. */
  hidden: { holeCards: Record<number, [Card, Card]> };
};

// No-limit hold'em rules for one hand, written for the simulator and checked by
// hand-written scenario expectations (scenarios/*.json). The existing
// poker-engine supplies cards, hand evaluation and an independent showdown
// settlement that every showdown is cross-checked against.
//
// Rules implemented:
// - Blinds: small blind left of the button, big blind left of that. Heads-up,
//   the button posts the small blind, acts first preflop and last after.
// - Every stack must be larger than the big blind (no short blinds in v0).
// - Minimum bet: the big blind. Minimum raise: the size of the last full bet or
//   raise on the street (big blind preflop). A player may always go all-in.
// - An all-in raise smaller than a full raise does not reopen betting for
//   players who already acted since the last full raise: they may only call
//   or fold.
// - Checking is allowed only with nothing to call; folding only when facing a bet.
// - An uncalled bet is returned at the end of the street.
// - When fewer than two players can still bet, the remaining board is dealt
//   without betting.
// - Pots: main and side pots from total contributions; pots with the same
//   eligible players are merged. Ties split evenly; odd chips go to the first
//   winner clockwise from the button.
import {
  compareHands,
  createDeck,
  getBestHand,
  HandCategory,
  settleShowdown,
  type Card,
  type Player,
} from "@poker-vision/poker-engine";
import { cardCode, parseCards, sameCard } from "./cards.js";
import { createRng, shuffle } from "./prng.js";
import {
  SEAT_COUNT,
  type ActionInput,
  type ActionRecord,
  type HandResult,
  type HandSetup,
  type LegalActions,
  type PotResult,
  type Street,
  type TableEvent,
  type TableEventType,
  type VisibleSeat,
  type VisibleState,
} from "./types.js";

type SeatState = {
  index: number;
  name: string;
  startStack: number;
  stack: number;
  streetBet: number;
  totalBet: number;
  hole: [Card, Card] | null;
  folded: boolean;
  allIn: boolean;
  label: string | null;
  handName: string | null;
  winner: boolean;
};

const STREETS: Street[] = ["preflop", "flop", "turn", "river"];
const BOARD_COUNT: Record<Street, number> = { preflop: 0, flop: 3, turn: 4, river: 5 };

export const HAND_NAMES: Record<HandCategory, string> = {
  [HandCategory.HIGH_CARD]: "High Card",
  [HandCategory.ONE_PAIR]: "One Pair",
  [HandCategory.TWO_PAIR]: "Two Pair",
  [HandCategory.THREE_OF_A_KIND]: "Three of a Kind",
  [HandCategory.STRAIGHT]: "Straight",
  [HandCategory.FLUSH]: "Flush",
  [HandCategory.FULL_HOUSE]: "Full House",
  [HandCategory.FOUR_OF_A_KIND]: "Four of a Kind",
  [HandCategory.STRAIGHT_FLUSH]: "Straight Flush",
};

export const formatChips = (n: number) => n.toLocaleString("en-US");

export class Hand {
  readonly setup: HandSetup;
  readonly events: TableEvent[] = [];
  readonly actions: ActionRecord[] = [];
  readonly sbSeat: number;
  readonly bbSeat: number;

  private seats: (SeatState | null)[];
  private board: Card[] = [];
  private fullBoard: Card[] = [];
  private street: Street = "preflop";
  private currentBet = 0;
  private minRaise = 0;
  private pending = new Set<number>();
  private canRaiseSet = new Set<number>();
  private toAct: number | null = null;
  private collected: number[] = [];
  private uncalled: HandResult["uncalled"] = [];
  private result: HandResult | null = null;

  constructor(setup: HandSetup) {
    validateSetup(setup);
    this.setup = setup;
    this.seats = setup.seats.map((s, index) =>
      s === null
        ? null
        : {
            index,
            name: s.name,
            startStack: s.stack,
            stack: s.stack,
            streetBet: 0,
            totalBet: 0,
            hole: null,
            folded: false,
            allIn: false,
            label: null,
            handName: null,
            winner: false,
          },
    );
    const occupied = this.occupied();
    if (occupied.length === 2) {
      this.sbSeat = setup.button;
      this.bbSeat = this.nextSeat(setup.button, (s) => s !== null);
    } else {
      this.sbSeat = this.nextSeat(setup.button, (s) => s !== null);
      this.bbSeat = this.nextSeat(this.sbSeat, (s) => s !== null);
    }

    this.emit("handStart", "Hand starts");
    this.post(this.sbSeat, setup.smallBlind, "SB");
    this.post(this.bbSeat, setup.bigBlind, "BB");
    this.currentBet = setup.bigBlind;
    this.minRaise = setup.bigBlind;
    this.emit("blinds", `Seat ${this.sbSeat + 1} posts SB ${setup.smallBlind}, seat ${this.bbSeat + 1} posts BB ${setup.bigBlind}`);

    this.deal();
    const canBet = this.bettors();
    this.pending = new Set(canBet);
    this.canRaiseSet = new Set(canBet);
    this.toAct = this.nextPending(this.bbSeat);
    this.emit("deal", "Hole cards dealt");
  }

  // ---- Queries ----

  get isComplete(): boolean {
    return this.result !== null;
  }

  get currentSeat(): number | null {
    return this.toAct;
  }

  get currentStreet(): Street {
    return this.street;
  }

  getResult(): HandResult {
    if (!this.result) throw new Error("Hand is not complete");
    return this.result;
  }

  holeCards(): Record<number, [Card, Card]> {
    const out: Record<number, [Card, Card]> = {};
    for (const s of this.seats) if (s?.hole) out[s.index] = s.hole;
    return out;
  }

  legalActions(): LegalActions {
    const seat = this.requireSeat(this.toAct);
    const toCall = Math.max(0, this.currentBet - seat.streetBet);
    const maxTo = seat.streetBet + seat.stack;
    const canBet = this.currentBet === 0 && seat.stack > 0;
    const canRaise = this.currentBet > 0 && this.canRaiseSet.has(seat.index) && seat.stack > toCall;
    const fullMin = canBet ? this.setup.bigBlind : this.currentBet + this.minRaise;
    return {
      seat: seat.index,
      toCall,
      canFold: toCall > 0,
      canCheck: toCall === 0,
      callAmount: toCall > 0 ? Math.min(toCall, seat.stack) : 0,
      canBet,
      canRaise,
      minTo: canBet || canRaise ? Math.min(fullMin, maxTo) : 0,
      maxTo: canBet || canRaise ? maxTo : 0,
    };
  }

  // ---- Actions ----

  act(input: ActionInput): ActionRecord {
    if (this.result) throw new Error("Hand is already complete");
    const seat = this.requireSeat(this.toAct);
    const legal = this.legalActions();
    const where = `seat ${seat.index + 1} (${seat.name}) on the ${this.street}`;
    let record: ActionRecord;

    let type = input.type;
    let to = "to" in input ? input.to : 0;
    if (type === "allin") {
      const maxTo = seat.streetBet + seat.stack;
      if (maxTo <= this.currentBet) type = "call";
      else if (legal.canBet) (type = "bet"), (to = maxTo);
      else if (legal.canRaise) (type = "raise"), (to = maxTo);
      else throw new Error(`All-in is not a legal raise for ${where}: betting was not reopened`);
    }

    switch (type) {
      case "fold":
        if (!legal.canFold) throw new Error(`Fold is not allowed for ${where}: nothing to call (check instead)`);
        seat.folded = true;
        record = this.record(seat, "fold", 0, "Fold");
        break;
      case "check":
        if (!legal.canCheck) throw new Error(`Check is not allowed for ${where}: ${legal.toCall} to call`);
        record = this.record(seat, "check", 0, "Check");
        break;
      case "call": {
        if (legal.toCall === 0) throw new Error(`Call is not allowed for ${where}: nothing to call`);
        const added = legal.callAmount;
        this.put(seat, added);
        record = this.record(seat, "call", added, seat.allIn ? `All-in ${formatChips(seat.streetBet)}` : `Call ${formatChips(added)}`);
        break;
      }
      case "bet":
      case "raise": {
        if (type === "bet" && !legal.canBet)
          throw new Error(`Bet is not allowed for ${where}: ${this.currentBet > 0 ? "there is already a bet (raise instead)" : "no chips"}`);
        if (type === "raise" && !legal.canRaise)
          throw new Error(
            `Raise is not allowed for ${where}: ${this.currentBet === 0 ? "no bet to raise (bet instead)" : "betting was not reopened or not enough chips"}`,
          );
        if (!Number.isInteger(to)) throw new Error(`Amount must be a whole number for ${where}`);
        if (to > legal.maxTo) throw new Error(`${type} to ${to} exceeds the stack for ${where} (max ${legal.maxTo})`);
        const fullMin = type === "bet" ? this.setup.bigBlind : this.currentBet + this.minRaise;
        if (to < fullMin && to !== legal.maxTo)
          throw new Error(`${type} to ${to} is below the minimum ${fullMin} for ${where} and is not all-in`);
        const increment = to - this.currentBet;
        const full = increment >= this.minRaise;
        const added = to - seat.streetBet;
        this.put(seat, added);
        const others = this.bettors().filter((i) => i !== seat.index);
        if (full) {
          this.minRaise = increment;
          this.pending = new Set(others);
          this.canRaiseSet = new Set(others);
        } else {
          // Short all-in: everyone must respond, but only players who have not
          // acted since the last full raise may raise again.
          for (const i of others) this.pending.add(i);
        }
        this.currentBet = to;
        const verb = type === "bet" ? `Bet ${formatChips(to)}` : `Raise to ${formatChips(to)}`;
        record = this.record(seat, type, added, seat.allIn ? `All-in ${formatChips(to)}` : verb);
        break;
      }
      default:
        throw new Error(`Unknown action for ${where}`);
    }

    this.pending.delete(seat.index);
    this.canRaiseSet.delete(seat.index);
    seat.label = record.label;
    this.actions.push(record);
    this.advance(record);
    return record;
  }

  // ---- Internals ----

  private record(seat: SeatState, type: ActionRecord["type"], added: number, label: string): ActionRecord {
    return { street: this.street, seat: seat.index, type, added, to: seat.streetBet, allIn: seat.allIn, label };
  }

  private advance(record: ActionRecord) {
    const verb =
      record.type === "fold" || record.type === "check"
        ? `${record.type}s`
        : record.type === "call"
          ? `calls ${record.added}`
          : `${record.type}s to ${record.to}`;
    const live = this.live();
    if (live.length === 1) {
      this.toAct = null;
      this.emit("action", `Seat ${record.seat + 1} ${verb}${record.allIn ? " (all-in)" : ""}`, record);
      this.finishUncontested(live[0] as SeatState);
      return;
    }
    if (this.pending.size === 0) {
      this.toAct = null;
      this.emit("action", `Seat ${record.seat + 1} ${verb}${record.allIn ? " (all-in)" : ""}`, record);
      this.endStreet();
      return;
    }
    this.toAct = this.nextPending(record.seat);
    this.emit("action", `Seat ${record.seat + 1} ${verb}${record.allIn ? " (all-in)" : ""}`, record);
  }

  private endStreet() {
    this.returnUncalled();
    this.collect();
    if (this.street === "river") {
      this.showdown();
      return;
    }
    this.street = STREETS[STREETS.indexOf(this.street) + 1] as Street;
    this.board = this.fullBoard.slice(0, BOARD_COUNT[this.street]);
    this.currentBet = 0;
    this.minRaise = this.setup.bigBlind;
    const bettors = this.bettors();
    if (bettors.length >= 2) {
      this.pending = new Set(bettors);
      this.canRaiseSet = new Set(bettors);
      this.toAct = this.nextPending(this.setup.button);
      this.emit("board", `${this.street} dealt: ${this.board.map(cardCode).join(" ")}`);
    } else {
      this.pending.clear();
      this.canRaiseSet.clear();
      this.toAct = null;
      this.emit("board", `${this.street} dealt: ${this.board.map(cardCode).join(" ")} (no betting: players all-in)`);
      this.endStreet();
    }
  }

  private returnUncalled() {
    const bets = this.occupied()
      .map((s) => s.streetBet)
      .sort((a, b) => b - a);
    const top = bets[0] ?? 0;
    const second = bets[1] ?? 0;
    if (top > second) {
      const seat = this.occupied().find((s) => s.streetBet === top) as SeatState;
      const amount = top - second;
      seat.streetBet -= amount;
      seat.totalBet -= amount;
      seat.stack += amount;
      if (seat.stack > 0) seat.allIn = false;
      this.uncalled.push({ seat: seat.index, amount, street: this.street });
    }
  }

  private collect() {
    const hadBets = this.occupied().some((s) => s.streetBet > 0);
    for (const s of this.occupied()) {
      s.streetBet = 0;
      if (!s.folded) s.label = s.allIn ? "All-in" : null;
    }
    this.collected = this.computePots().map((p) => p.amount);
    if (hadBets) this.emit("collect", `Bets collected into the pot: ${this.collected.map(formatChips).join(" + ")}`);
  }

  /** Main and side pots from total contributions (independent of poker-engine). */
  private computePots(): { amount: number; eligible: number[] }[] {
    const seats = this.occupied();
    const levels = [...new Set(seats.map((s) => s.totalBet).filter((v) => v > 0))].sort((a, b) => a - b);
    const pots: { amount: number; eligible: number[] }[] = [];
    let prev = 0;
    for (const level of levels) {
      let amount = 0;
      for (const s of seats) amount += Math.max(0, Math.min(s.totalBet, level) - prev);
      const eligible = seats.filter((s) => !s.folded && s.totalBet >= level).map((s) => s.index);
      const last = pots.at(-1);
      if (last && sameSet(last.eligible, eligible)) last.amount += amount;
      else if (eligible.length === 0 && last) last.amount += amount;
      else pots.push({ amount, eligible });
      prev = level;
    }
    return pots;
  }

  private finishUncontested(winner: SeatState) {
    this.returnUncalled();
    const potsBefore = this.computePots();
    this.collect();
    const total = potsBefore.reduce((a, p) => a + p.amount, 0);
    winner.stack += total;
    winner.winner = true;
    winner.label = `Wins ${formatChips(total)}`;
    this.collected = [];
    const pots: PotResult[] = [{ amount: total, eligible: [winner.index], winners: [winner.index], shares: { [winner.index]: total } }];
    this.complete(false, pots);
    this.emit("payout", `Seat ${winner.index + 1} wins ${total} without showdown`);
  }

  private showdown() {
    this.board = this.fullBoard.slice(0, 5);
    const live = this.live();
    const evaluations = new Map(live.map((s) => [s.index, getBestHand([...(s.hole as [Card, Card]), ...this.board])]));
    for (const s of live) s.handName = HAND_NAMES[(evaluations.get(s.index) as ReturnType<typeof getBestHand>).category];
    this.street = "river";
    this.toAct = null;
    const showdownState = "showdown";
    this.emit("showdown", `Showdown: ${live.map((s) => `seat ${s.index + 1} ${s.handName}`).join(", ")}`, undefined, showdownState);

    const order = this.clockwiseFromButton();
    const pots: PotResult[] = this.computePots().map((pot) => {
      let best: ReturnType<typeof getBestHand> | null = null;
      let winners: number[] = [];
      for (const i of order) {
        if (!pot.eligible.includes(i)) continue;
        const ev = evaluations.get(i) as ReturnType<typeof getBestHand>;
        const cmp = best === null ? 1 : compareHands(ev, best);
        if (cmp > 0) (best = ev), (winners = [i]);
        else if (cmp === 0) winners.push(i);
      }
      const share = Math.floor(pot.amount / winners.length);
      const odd = pot.amount - share * winners.length;
      const shares: Record<number, number> = {};
      winners.forEach((w, k) => (shares[w] = share + (k < odd ? 1 : 0)));
      return { amount: pot.amount, eligible: pot.eligible, winners, shares };
    });

    const payouts: Record<number, number> = {};
    for (const p of pots) for (const [w, v] of Object.entries(p.shares)) payouts[+w] = (payouts[+w] ?? 0) + v;
    this.crossCheckWithEngine(pots, payouts, order);

    for (const [w, v] of Object.entries(payouts)) {
      const s = this.seats[+w] as SeatState;
      s.stack += v;
      s.winner = true;
      s.label = `Wins ${formatChips(v)}`;
    }
    this.collected = [];
    this.complete(true, pots);
    this.emit("payout", `Payout: ${Object.entries(payouts).map(([w, v]) => `seat ${+w + 1} wins ${v}`).join(", ")}`, undefined, "complete");
  }

  /** Independent settlement by poker-engine; any disagreement is a bug in one of them. */
  private crossCheckWithEngine(pots: PotResult[], payouts: Record<number, number>, order: number[]) {
    const players: Player[] = order.map((i) => {
      const s = this.seats[i] as SeatState;
      return {
        id: String(i),
        name: s.name,
        position: "BTN",
        stack: s.stack,
        status: s.folded ? "folded" : s.allIn ? "all_in" : "active",
        ...(s.hole ? { holeCards: s.hole } : {}),
      };
    });
    const contributions = Object.fromEntries(order.map((i) => [String(i), (this.seats[i] as SeatState).totalBet]));
    const engine = settleShowdown(players, this.board, contributions);
    // poker-engine may split one pot into several with the same eligible
    // players (one per contribution level) and assigns odd chips per piece, so
    // compare pots after merging by eligible set: amount and winners must match
    // exactly; per-seat payouts may differ only by those odd chips.
    const merged: { amount: number; eligible: string; winners: string }[] = [];
    for (const p of engine.pots) {
      const eligible = [...p.eligiblePlayerIds].sort().join(",");
      const last = merged.at(-1);
      if (last && last.eligible === eligible) last.amount += p.amount;
      else merged.push({ amount: p.amount, eligible, winners: [...p.winnerIds].sort().join(",") });
    }
    const mine = pots.map((p) => ({
      amount: p.amount,
      eligible: p.eligible.map(String).sort().join(","),
      winners: p.winners.map(String).sort().join(","),
    }));
    if (JSON.stringify(mine) !== JSON.stringify(merged))
      throw new Error(`Showdown pots differ from poker-engine (hand ${this.setup.handId}): simulator ${JSON.stringify(mine)}, engine ${JSON.stringify(merged)}`);
    for (const i of order) {
      const diff = Math.abs((payouts[i] ?? 0) - (engine.payouts[String(i)] ?? 0));
      if (diff >= engine.pots.length)
        throw new Error(`Showdown payout mismatch for seat ${i + 1} beyond odd chips (hand ${this.setup.handId})`);
    }
  }

  private complete(showdown: boolean, pots: PotResult[]) {
    const payouts: Record<number, number> = {};
    for (const p of pots) for (const [w, v] of Object.entries(p.shares)) payouts[+w] = (payouts[+w] ?? 0) + v;
    const startStacks: Record<number, number> = {};
    const finalStacks: Record<number, number> = {};
    const shownHands: Record<number, string> = {};
    for (const s of this.occupied()) {
      startStacks[s.index] = s.startStack;
      finalStacks[s.index] = s.stack;
      if (showdown && !s.folded && s.handName) shownHands[s.index] = s.handName;
    }
    const before = Object.values(startStacks).reduce((a, b) => a + b, 0);
    const after = Object.values(finalStacks).reduce((a, b) => a + b, 0);
    if (before !== after) throw new Error(`Chip conservation violated: ${before} before, ${after} after (hand ${this.setup.handId})`);
    this.result = {
      endStreet: this.street,
      showdown,
      board: [...this.board],
      uncalled: [...this.uncalled],
      pots,
      payouts,
      startStacks,
      finalStacks,
      shownHands,
    };
  }

  private deal() {
    const fixedHole = this.setup.fixedCards?.hole ?? {};
    const fixedBoard = this.setup.fixedCards?.board ? parseCards(this.setup.fixedCards.board) : [];
    const fixed: Card[] = [...fixedBoard];
    const holeBySeat = new Map<number, Card[]>();
    for (const [k, v] of Object.entries(fixedHole)) {
      const cards = parseCards(v);
      if (cards.length !== 2) throw new Error(`Seat ${+k + 1} needs exactly 2 fixed hole cards, got "${v}"`);
      holeBySeat.set(+k, cards);
      fixed.push(...cards);
    }
    for (let i = 0; i < fixed.length; i++)
      for (let j = i + 1; j < fixed.length; j++)
        if (sameCard(fixed[i] as Card, fixed[j] as Card)) throw new Error(`Card ${cardCode(fixed[i] as Card)} is fixed twice`);
    if (fixedBoard.length > 5) throw new Error("A board has at most 5 cards");

    const deck = shuffle(
      createDeck().filter((c) => !fixed.some((f) => sameCard(f, c))),
      createRng(this.setup.seed),
    );
    for (const i of this.clockwiseFromButton()) {
      const seat = this.seats[i] as SeatState;
      const cards = holeBySeat.get(i) ?? [deck.pop() as Card, deck.pop() as Card];
      seat.hole = [cards[0] as Card, cards[1] as Card];
    }
    for (const k of holeBySeat.keys()) if (!this.seats[k]) throw new Error(`Fixed hole cards for empty seat ${k + 1}`);
    this.fullBoard = [...fixedBoard];
    while (this.fullBoard.length < 5) this.fullBoard.push(deck.pop() as Card);
  }

  private post(index: number, amount: number, what: "SB" | "BB") {
    const seat = this.seats[index] as SeatState;
    this.put(seat, amount);
    seat.label = `${what} ${formatChips(amount)}`;
  }

  private put(seat: SeatState, amount: number) {
    if (amount < 0 || amount > seat.stack) throw new Error(`Internal: cannot put ${amount} from stack ${seat.stack}`);
    seat.stack -= amount;
    seat.streetBet += amount;
    seat.totalBet += amount;
    if (seat.stack === 0) seat.allIn = true;
  }

  private occupied(): SeatState[] {
    return this.seats.filter((s): s is SeatState => s !== null);
  }

  private live(): SeatState[] {
    return this.occupied().filter((s) => !s.folded);
  }

  /** Seats that can still put chips in. */
  private bettors(): number[] {
    return this.occupied()
      .filter((s) => !s.folded && !s.allIn)
      .map((s) => s.index);
  }

  private clockwiseFromButton(): number[] {
    const out: number[] = [];
    for (let k = 1; k <= SEAT_COUNT; k++) {
      const i = (this.setup.button + k) % SEAT_COUNT;
      if (this.seats[i]) out.push(i);
    }
    return out;
  }

  private nextSeat(from: number, pred: (s: SeatState | null, i: number) => boolean): number {
    for (let k = 1; k <= SEAT_COUNT; k++) {
      const i = (from + k) % SEAT_COUNT;
      if (pred(this.seats[i] ?? null, i)) return i;
    }
    throw new Error("Internal: no seat found");
  }

  private nextPending(from: number): number {
    return this.nextSeat(from, (_s, i) => this.pending.has(i));
  }

  private requireSeat(index: number | null): SeatState {
    if (index === null) throw new Error("No player is to act");
    return this.seats[index] as SeatState;
  }

  private emit(type: TableEventType, description: string, action?: ActionRecord, street?: VisibleState["street"]) {
    const event: TableEvent = {
      type,
      description,
      visible: this.visible(street ?? this.street),
      hidden: { holeCards: structuredClone(this.holeCards()) },
    };
    if (action) event.action = { ...action };
    this.events.push(event);
  }

  private visible(street: VisibleState["street"]): VisibleState {
    const reveal = street === "showdown" || street === "complete";
    const seats: (VisibleSeat | null)[] = this.seats.map((s) => {
      if (!s) return null;
      let cards: VisibleSeat["cards"] = null;
      if (s.hole && !s.folded) {
        const faceUp = s.index === this.setup.heroSeat || reveal;
        cards = faceUp ? [{ ...s.hole[0] }, { ...s.hole[1] }] : ["back", "back"];
      }
      return {
        seat: s.index,
        name: s.name,
        stack: s.stack,
        bet: s.streetBet,
        cards,
        folded: s.folded,
        allIn: s.allIn,
        acting: this.toAct === s.index,
        label: s.label,
        handName: reveal ? s.handName : null,
        winner: s.winner,
      };
    });
    const bets = this.occupied().reduce((a, s) => a + s.streetBet, 0);
    const pots = [...this.collected];
    return {
      handId: this.setup.handId,
      smallBlind: this.setup.smallBlind,
      bigBlind: this.setup.bigBlind,
      street,
      button: this.setup.button,
      heroSeat: this.setup.heroSeat,
      board: this.board.map((c) => ({ ...c })),
      pots,
      totalPot: pots.reduce((a, b) => a + b, 0) + bets,
      seats,
    };
  }
}

function sameSet(a: number[], b: number[]) {
  return a.length === b.length && a.every((x) => b.includes(x));
}

export function validateSetup(setup: HandSetup) {
  if (setup.seats.length !== SEAT_COUNT) throw new Error(`A table has ${SEAT_COUNT} seats, got ${setup.seats.length}`);
  const occupied = setup.seats.filter((s) => s !== null).length;
  if (occupied < 2) throw new Error("A hand needs at least 2 players");
  if (!Number.isInteger(setup.smallBlind) || !Number.isInteger(setup.bigBlind) || setup.smallBlind <= 0 || setup.bigBlind <= setup.smallBlind)
    throw new Error("Blinds must be positive whole numbers with SB < BB");
  if (!setup.seats[setup.button]) throw new Error(`The button seat ${setup.button + 1} is empty`);
  if (!setup.seats[setup.heroSeat]) throw new Error(`The hero seat ${setup.heroSeat + 1} is empty`);
  setup.seats.forEach((s, i) => {
    if (!s) return;
    if (!Number.isInteger(s.stack) || s.stack <= setup.bigBlind)
      throw new Error(`Seat ${i + 1} stack must be a whole number larger than the big blind`);
    if (!s.name.trim() || s.name.length > 14) throw new Error(`Seat ${i + 1} name must be 1-14 characters`);
  });
}

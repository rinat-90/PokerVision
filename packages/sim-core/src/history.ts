// Hand history export: JSON (machine-checkable) and text (for people).
import { cardsCode } from "./cards.js";
import { formatChips, type Hand } from "./hand.js";
import type { ActionRecord, HandResult, HandSetup, Street } from "./types.js";

export type HandHistory = {
  handId: string;
  seed: number;
  game: "NLHE";
  smallBlind: number;
  bigBlind: number;
  button: number;
  heroSeat: number;
  seats: { seat: number; name: string; startStack: number; holeCards: string }[];
  actions: (ActionRecord & { name: string })[];
  board: string;
  result: Omit<HandResult, "board"> & { board: string };
};

export function handHistory(hand: Hand): HandHistory {
  const setup: HandSetup = hand.setup;
  const result = hand.getResult();
  const hole = hand.holeCards();
  const name = (seat: number) => setup.seats[seat]?.name ?? `Seat ${seat + 1}`;
  return {
    handId: setup.handId,
    seed: setup.seed,
    game: "NLHE",
    smallBlind: setup.smallBlind,
    bigBlind: setup.bigBlind,
    button: setup.button,
    heroSeat: setup.heroSeat,
    seats: setup.seats.flatMap((s, seat) =>
      s ? [{ seat, name: s.name, startStack: s.stack, holeCards: hole[seat] ? cardsCode(hole[seat]) : "" }] : [],
    ),
    actions: hand.actions.map((a) => ({ ...a, name: name(a.seat) })),
    board: cardsCode(result.board),
    result: { ...result, board: cardsCode(result.board) },
  };
}

export function handHistoryText(h: HandHistory): string {
  const lines: string[] = [];
  const n = (seat: number) => `Seat ${seat + 1} ${h.seats.find((s) => s.seat === seat)?.name ?? ""}`.trim();
  lines.push(`PokerVision Simulator hand ${h.handId} (seed ${h.seed}): NLHE ${formatChips(h.smallBlind)}/${formatChips(h.bigBlind)}`);
  lines.push(`Button: Seat ${h.button + 1}. Hero: Seat ${h.heroSeat + 1}.`);
  for (const s of h.seats) lines.push(`  ${n(s.seat)}: ${formatChips(s.startStack)} [${s.holeCards}]`);
  const boardCards = h.board.split(" ");
  const streetBoard: Record<Street, string> = {
    preflop: "",
    flop: boardCards.slice(0, 3).join(" "),
    turn: boardCards.slice(0, 4).join(" "),
    river: boardCards.slice(0, 5).join(" "),
  };
  let street: Street | null = null;
  for (const a of h.actions) {
    if (a.street !== street) {
      street = a.street;
      lines.push(`*** ${street.toUpperCase()} ***${streetBoard[street] ? ` [${streetBoard[street]}]` : ""}`);
    }
    lines.push(`  ${n(a.seat)}: ${a.label}${a.allIn && !a.label.startsWith("All-in") ? " (all-in)" : ""}`);
  }
  for (const u of h.result.uncalled) lines.push(`  Uncalled ${formatChips(u.amount)} returned to ${n(u.seat)} (${u.street})`);
  if (h.result.showdown) {
    lines.push(`*** SHOWDOWN *** [${h.board}]`);
    for (const [seat, handName] of Object.entries(h.result.shownHands))
      lines.push(`  ${n(+seat)} shows [${h.seats.find((s) => s.seat === +seat)?.holeCards}] ${handName}`);
  }
  lines.push("*** RESULT ***");
  h.result.pots.forEach((p, i) => {
    const label = h.result.pots.length === 1 ? "Pot" : i === 0 ? "Main pot" : `Side pot ${i}`;
    const shares = Object.entries(p.shares).map(([w, v]) => `${n(+w)} ${formatChips(v)}`).join(", ");
    lines.push(`  ${label} ${formatChips(p.amount)} (eligible: ${p.eligible.map((e) => e + 1).join(", ")}) won by ${shares}`);
  });
  for (const s of h.seats) {
    const start = s.startStack;
    const end = h.result.finalStacks[s.seat] ?? start;
    lines.push(`  ${n(s.seat)}: ${formatChips(start)} -> ${formatChips(end)} (${end - start >= 0 ? "+" : ""}${formatChips(end - start)})`);
  }
  return `${lines.join("\n")}\n`;
}

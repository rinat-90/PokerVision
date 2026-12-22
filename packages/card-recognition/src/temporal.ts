// Temporal observation tracking: turns per-state slot observations into card
// episodes (a card lying in a slot from one time to another) and table events,
// keeping timestamps and reporting contradictions instead of resolving them.

export type ObservedValue = { state: "empty" | "faceDown" | "faceUp" | "unclear"; card: string | null; size: "small" | "large" };
export type TimedStep = { stateIndex: number; firstFrame: number; wallClockMs: number; ptsSec: number; slots: Record<string, ObservedValue> };

export type Episode = {
  slot: string;
  /** Confirmed identity, or null when it was never read with confidence. */
  card: string | null;
  faceDown: boolean;
  /** Identities read during the episode (more than one is a contradiction). */
  identities: string[];
  startMs: number;
  endMs: number | null;
  startFrame: number;
  firstConfirmedMs: number | null;
  firstConfirmedFrame: number | null;
  observations: number;
  unknownObservations: number;
  size: "small" | "large";
};

export type TableEventType = "heroCards" | "flop" | "turn" | "river" | "showdownCards" | "cardsCleared";
export type TableEvent = { type: TableEventType; wallClockMs: number; ptsSec: number; frame: number; slots: string[]; cards: (string | null)[] };
export type Contradiction = { type: "identityChanged" | "duplicate" | "boardOrder"; wallClockMs: number; frame: number; detail: string };

export type TemporalResult = { episodes: Episode[]; events: TableEvent[]; contradictions: Contradiction[] };

const BOARD = ["board-0", "board-1", "board-2", "board-3", "board-4"];

export function trackTemporal(steps: TimedStep[], duplicates: { wallClockMs: number; frame: number; cards: string[] }[] = []): TemporalResult {
  const episodes: Episode[] = [];
  const open = new Map<string, Episode>();
  const contradictions: Contradiction[] = duplicates.map((d) => ({
    type: "duplicate" as const,
    wallClockMs: d.wallClockMs,
    frame: d.frame,
    detail: `same card in two places: ${d.cards.join(", ")}`,
  }));
  const events: TableEvent[] = [];
  const announced = new Set<string>();
  let hadCards = false;

  for (const step of steps) {
    for (const [slot, v] of Object.entries(step.slots)) {
      let ep = open.get(slot);
      if (v.state === "empty") {
        if (ep) {
          ep.endMs = step.wallClockMs;
          open.delete(slot);
        }
        continue;
      }
      if (!ep) {
        ep = {
          slot, card: null, faceDown: v.state === "faceDown", identities: [], startMs: step.wallClockMs, endMs: null,
          startFrame: step.firstFrame, firstConfirmedMs: null, firstConfirmedFrame: null, observations: 0, unknownObservations: 0, size: v.size,
        };
        open.set(slot, ep);
        episodes.push(ep);
      }
      ep.observations++;
      if (v.state === "faceDown") ep.faceDown = true;
      if (v.card) {
        if (!ep.identities.includes(v.card)) {
          ep.identities.push(v.card);
          if (ep.identities.length > 1)
            contradictions.push({ type: "identityChanged", wallClockMs: step.wallClockMs, frame: step.firstFrame, detail: `${slot}: ${ep.identities.join(" then ")} without the slot emptying` });
        }
        if (ep.firstConfirmedMs === null) {
          ep.firstConfirmedMs = step.wallClockMs;
          ep.firstConfirmedFrame = step.firstFrame;
        }
        ep.card = ep.identities.length === 1 ? v.card : null;
      } else if (v.state === "faceUp" || v.state === "unclear") ep.unknownObservations++;
    }

    // Table events, announced once per episode set.
    const conf = (slot: string) => open.get(slot)?.card ?? null;
    const present = (slot: string) => open.has(slot);
    const emit = (type: TableEventType, slots: string[], key: string) => {
      if (announced.has(key)) return;
      announced.add(key);
      events.push({ type, wallClockMs: step.wallClockMs, ptsSec: step.ptsSec, frame: step.firstFrame, slots, cards: slots.map(conf) });
    };
    const heroSlots = Object.entries(step.slots).filter(([, v]) => v.size === "large" && v.state !== "empty").map(([s]) => s);
    if (heroSlots.length === 2 && heroSlots.every((s) => conf(s))) emit("heroCards", heroSlots, `hero:${heroSlots.map((s) => open.get(s)?.startMs).join()}`);
    const flop = BOARD.slice(0, 3);
    if (flop.every((s) => conf(s))) emit("flop", flop, `flop:${open.get("board-0")?.startMs}`);
    for (const [i, type] of [[3, "turn"], [4, "river"]] as const) {
      const s = BOARD[i] as string;
      if (conf(s)) {
        if (!BOARD.slice(0, i).every(present))
          contradictions.push({ type: "boardOrder", wallClockMs: step.wallClockMs, frame: step.firstFrame, detail: `${type} card seen before earlier board cards` });
        emit(type, [s], `${type}:${open.get(s)?.startMs}`);
      }
    }
    for (const [s, v] of Object.entries(step.slots))
      if (v.size === "small" && s.startsWith("seat-") && conf(s)) {
        const seat = s.replace(/-card-\d$/, "");
        const pair = [`${seat}-card-0`, `${seat}-card-1`];
        if (pair.every((p) => conf(p))) emit("showdownCards", pair, `show:${pair.map((p) => open.get(p)?.startMs).join()}`);
      }
    const anyCards = Object.values(step.slots).some((v) => v.state !== "empty");
    if (hadCards && !anyCards) emit("cardsCleared", [], `clear:${step.wallClockMs}`);
    hadCards = anyCards;
  }
  return { episodes, events, contradictions };
}

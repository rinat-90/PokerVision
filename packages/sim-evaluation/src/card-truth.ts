// Ground truth for card slots at a given capture time. Evaluation only: the
// recognition engine never sees any of this.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseNdjson } from "./align";

export type TruthValue = "empty" | "back" | string; // string = card code such as "Ah"
export type SlotTruth = {
  /** Values the slot may legitimately show at this time (two around a state change). */
  acceptable: TruthValue[];
  /** One unambiguous value, no state change or fade nearby. */
  strict: boolean;
  /** The rank and suit index is covered by an occluder (unreadable by design). */
  indexCovered: boolean;
  /** Part of the card (not the index) is covered. */
  partlyCovered: boolean;
  /** The state shown (the later one when ambiguous). */
  stateId: number;
  handId: string;
  street: string;
  heroSeat: number;
};

type Occ = { slot: string; coversIndex: boolean };
type TruthState = { stateId: number; handId: string; type: string; wallClockMs: number; occlusions?: Occ[]; visible: any };

export type RunTruth = { states: TruthState[]; fadeMs: number; runEndMs: number | null; manifest: any };

export function loadRunTruth(runDir: string): RunTruth {
  const lines = parseNdjson(readFileSync(join(runDir, "truth.ndjson"), "utf8")) as any[];
  const manifest = JSON.parse(readFileSync(join(runDir, "manifest.json"), "utf8"));
  const end = lines.find((l) => l.type === "runComplete");
  return {
    states: lines.filter((l) => typeof l.stateId === "number" && l.visible) as TruthState[],
    fadeMs: manifest.options?.fadeMs ?? 0,
    runEndMs: end?.wallClockMs ?? null,
    manifest,
  };
}

const SUIT: Record<string, string> = { clubs: "c", diamonds: "d", hearts: "h", spades: "s" };
export function cardCode(c: { rank: string; suit: string }): string {
  return `${c.rank}${SUIT[c.suit] ?? "?"}`;
}

export function slotValues(visible: any): Map<string, TruthValue> {
  const m = new Map<string, TruthValue>();
  for (let i = 0; i < 5; i++) {
    const c = visible.board[i];
    m.set(`board-${i}`, c ? cardCode(c) : "empty");
  }
  for (let s = 0; s < 6; s++) {
    const seat = visible.seats[s];
    for (const i of [0, 1]) {
      const c = seat?.cards?.[i];
      m.set(`seat-${s}-card-${i}`, !c ? "empty" : c === "back" ? "back" : cardCode(c));
    }
  }
  return m;
}

/** Before a state's paint stamp, and this long after it, the previous state may still be on screen. */
export const AMBIGUOUS_BEFORE_MS = 120;
export const AMBIGUOUS_AFTER_MS = 40;

export class TruthTimeline {
  private values: Map<string, TruthValue>[];
  constructor(readonly run: RunTruth) {
    this.values = run.states.map((s) => slotValues(s.visible));
  }

  /** Index of the state painted at or before `ms` (-1 before the first). */
  stateIndexAt(ms: number): number {
    let lo = 0;
    let hi = this.run.states.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if ((this.run.states[mid] as TruthState).wallClockMs <= ms) {
        ans = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return ans;
  }

  inRun(ms: number): boolean {
    const first = this.run.states[0];
    if (!first || ms < first.wallClockMs + AMBIGUOUS_AFTER_MS) return false;
    return this.run.runEndMs === null || ms < this.run.runEndMs - AMBIGUOUS_BEFORE_MS;
  }

  slotAt(ms: number, slot: string): SlotTruth | null {
    const k = this.stateIndexAt(ms);
    if (k < 0) return null;
    const cur = this.run.states[k] as TruthState;
    const candidates = [k];
    const next = this.run.states[k + 1];
    if (next && next.wallClockMs - ms < AMBIGUOUS_BEFORE_MS) candidates.push(k + 1);
    if (ms - cur.wallClockMs < AMBIGUOUS_AFTER_MS && k > 0) candidates.push(k - 1);
    const acceptable = [...new Set(candidates.map((i) => (this.values[i] as Map<string, TruthValue>).get(slot) as TruthValue))];
    const occs = candidates.flatMap((i) => ((this.run.states[i] as TruthState).occlusions ?? []).filter((o) => o.slot === slot));
    // A card that is new in the current state is fading in for fadeMs.
    const prevValue = k > 0 ? (this.values[k - 1] as Map<string, TruthValue>).get(slot) : "empty";
    const curValue = (this.values[k] as Map<string, TruthValue>).get(slot);
    const fading = this.run.fadeMs > 0 && curValue !== prevValue && curValue !== "empty" && ms - cur.wallClockMs < this.run.fadeMs + 60;
    if (fading && !acceptable.includes(prevValue as TruthValue)) acceptable.push(prevValue as TruthValue);
    const occChanges = new Set(candidates.map((i) => JSON.stringify(((this.run.states[i] as TruthState).occlusions ?? []).filter((o) => o.slot === slot)))).size > 1;
    const shown = this.run.states[candidates.includes(k + 1) ? k + 1 : k] as TruthState;
    return {
      acceptable,
      strict: acceptable.length === 1 && !fading && !occChanges,
      indexCovered: occs.some((o) => o.coversIndex),
      partlyCovered: occs.some((o) => !o.coversIndex),
      stateId: shown.stateId,
      handId: shown.handId,
      street: shown.visible.street,
      heroSeat: shown.visible.heroSeat,
    };
  }
}

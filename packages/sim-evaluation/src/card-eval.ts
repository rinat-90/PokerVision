// Scores card recognition output against ground truth. Evaluation only.
import type { RecognitionOutput } from "@poker-vision/card-recognition";
import { TruthTimeline } from "./card-truth";

export type Category = "readable" | "masked" | "faceDown" | "empty" | "transition";
export type Outcome = "correct" | "declined" | "wrong";
export type Instance = {
  recording: string;
  handId: string;
  slot: string;
  position: string;
  street: string;
  category: Category;
  truth: string[];
  partlyCovered: boolean;
  outcome: Outcome;
  answer: string | null;
  candidate: string | null;
  confidence: number | null;
  rankScore: number | null;
  rankMargin: number | null;
  suitScore: number | null;
  suitMargin: number | null;
  reason: string | null;
  firstFrame: number;
  lastFrame: number;
  frames: number;
  states: number;
};

/** See evaluate(): past the 120 ms ambiguity window, well inside a 400 ms table state. */
export const JUDGE_AFTER_MS = 150;

const SEVERITY: Record<Outcome, number> = { correct: 0, declined: 1, wrong: 2 };

function sigDiff(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
  return a.length ? s / a.length : 0;
}

export function positionOf(slot: string, heroSeat: number): string {
  const b = /^board-(\d)$/.exec(slot);
  if (b) return ["flop-1", "flop-2", "flop-3", "turn", "river"][Number(b[1])] as string;
  const seat = Number(/^seat-(\d)/.exec(slot)?.[1]);
  return seat === heroSeat ? "hero" : `opponent-seat-${seat + 1}`;
}

/**
 * One instance = one slot over consecutive visual states with the same truth
 * and near-identical pixels; repeated frames therefore count once. The
 * instance takes the worst outcome of its observations.
 */
export function evaluate(rec: RecognitionOutput, truth: TruthTimeline, recordingName: string): Instance[] {
  const out: Instance[] = [];
  const open = new Map<string, { inst: Instance; sig: number[]; key: string }>();
  rec.states.forEach((st, k) => {
    // A visual state stays on screen until the next one starts (macOS sends no
    // frames while nothing changes). It is judged shortly after it starts:
    // late enough to leave the moment of change, early enough not to reach a
    // later table state whose frames were never delivered (sparse capture).
    const next = rec.states[k + 1];
    const until = next ? next.startWallClockMs : st.endWallClockMs;
    const at = st.startWallClockMs + Math.min(JUDGE_AFTER_MS, Math.max(0, until - st.startWallClockMs) / 2);
    if (!truth.inRun(at)) {
      open.clear();
      return;
    }
    for (const o of st.slots) {
      const t = truth.slotAt(at, o.slot);
      if (!t) continue;
      const only = t.acceptable[0] as string;
      let category: Category;
      if (!t.strict) category = "transition";
      else if (only === "empty") category = "empty";
      else if (only === "back") category = "faceDown";
      else category = t.indexCovered ? "masked" : "readable";
      let outcome: Outcome;
      if (category === "readable") outcome = o.card === only ? "correct" : o.card === null ? "declined" : "wrong";
      else if (category === "transition") outcome = o.card !== null && !t.acceptable.includes(o.card) ? "wrong" : o.card ? "correct" : "declined";
      else outcome = o.card === null ? "correct" : "wrong";
      const key = `${category}|${t.acceptable.join(",")}|${t.partlyCovered}`;
      const prev = open.get(o.slot);
      if (prev && prev.key === key && sigDiff(prev.sig, o.sig) < 4) {
        const inst = prev.inst;
        inst.lastFrame = st.lastFrame;
        inst.frames += st.frameCount;
        inst.states++;
        if (SEVERITY[outcome] > SEVERITY[inst.outcome]) Object.assign(inst, pick(o, outcome));
        prev.sig = o.sig;
        continue;
      }
      const inst: Instance = {
        recording: recordingName, handId: t.handId, slot: o.slot, position: positionOf(o.slot, t.heroSeat), street: t.street,
        category, truth: t.acceptable, partlyCovered: t.partlyCovered, ...pick(o, outcome),
        firstFrame: st.firstFrame, lastFrame: st.lastFrame, frames: st.frameCount, states: 1,
      };
      out.push(inst);
      open.set(o.slot, { inst, sig: o.sig, key });
    }
  });
  return out;
}

function pick(o: RecognitionOutput["states"][number]["slots"][number], outcome: Outcome) {
  return {
    outcome, answer: o.card, candidate: o.candidate, confidence: o.confidence,
    rankScore: o.rankScore, rankMargin: o.rankMargin, suitScore: o.suitScore, suitMargin: o.suitMargin, reason: o.reason,
  };
}

// ---------- statistics ----------

export function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 1];
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const r = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - r) / d), Math.min(1, (c + r) / d)];
}

/** Percentile bootstrap over hands (clusters), for a ratio statistic. */
export function clusterBootstrap(items: Instance[], num: (i: Instance) => boolean, den: (i: Instance) => boolean, reps = 2000, seed = 7): [number, number] {
  const byHand = new Map<string, [number, number]>();
  for (const i of items) {
    const key = `${i.recording}/${i.handId}`;
    const v = byHand.get(key) ?? [0, 0];
    if (den(i)) {
      v[1]++;
      if (num(i)) v[0]++;
    }
    byHand.set(key, v);
  }
  const hands = [...byHand.values()];
  if (!hands.length) return [0, 1];
  let s = seed >>> 0;
  const rand = () => ((s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0) / 4294967296);
  const stats: number[] = [];
  for (let r = 0; r < reps; r++) {
    let k = 0;
    let n = 0;
    for (let h = 0; h < hands.length; h++) {
      const pickH = hands[Math.floor(rand() * hands.length)] as [number, number];
      k += pickH[0];
      n += pickH[1];
    }
    stats.push(n ? k / n : 1);
  }
  stats.sort((a, b) => a - b);
  return [stats[Math.floor(0.025 * reps)] as number, stats[Math.floor(0.975 * reps)] as number];
}

export type Rate = { k: number; n: number; rate: number | null; wilson95: [number, number]; handBootstrap95: [number, number] };
export function rate(items: Instance[], num: (i: Instance) => boolean, den: (i: Instance) => boolean): Rate {
  const d = items.filter(den);
  const k = d.filter(num).length;
  return { k, n: d.length, rate: d.length ? k / d.length : null, wilson95: wilson(k, d.length), handBootstrap95: clusterBootstrap(items, num, den) };
}

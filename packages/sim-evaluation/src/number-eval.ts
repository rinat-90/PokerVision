// Scores amount recognition output against ground truth. Evaluation only.
// Same instance and timing rules as card scoring (card-eval.ts).
import type { NumbersOutput } from "@poker-vision/numeric-recognition";
import { JUDGE_AFTER_MS, clusterBootstrap, wilson } from "./card-eval";
import { kindOf, type NumberTimeline } from "./number-truth";

export type NumberCategory = "readable" | "covered" | "nonNumeric" | "empty" | "transition";
export type NumberOutcome = "correct" | "declined" | "wrong";
export type NumberInstance = {
  recording: string;
  handId: string;
  field: string;
  kind: "pot" | "stack" | "bet";
  street: string;
  category: NumberCategory;
  truth: string[];
  /** An occluder sits beside the amount (not over it). */
  near: boolean;
  occlusionMode: string | null;
  outcome: NumberOutcome;
  answer: string | null;
  /** Worst-case state the recognizer reported: read, unknown or empty. */
  state: string;
  reason: string | null;
  confidence: number | null;
  minScore: number | null;
  minMargin: number | null;
  centerOffset: number | null;
  /** Gap before the visual state's first frame, ms (late or sparse frames). */
  gapBeforeMs: number;
  firstFrame: number;
  lastFrame: number;
  frames: number;
  states: number;
};

const SEVERITY: Record<NumberOutcome, number> = { correct: 0, declined: 1, wrong: 2 };

function sigDiff(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
  return a.length ? s / a.length : 0;
}

/** The recognizer's answer as text, or null when it reported no amount. */
export function answerOf(f: NumbersOutput["states"][number]["fields"][number]): string | null {
  return f.state === "read" && f.amount ? f.amount.text : null;
}

/**
 * One instance = one field over consecutive visual states with the same truth
 * and near-identical pixels; repeated frames count once and the instance takes
 * its worst outcome. A readable amount is correct only when read exactly
 * (text and integer value); a declined readable amount counts against F3.
 */
export function evaluateNumbers(rec: NumbersOutput, truth: NumberTimeline, recordingName: string): NumberInstance[] {
  const out: NumberInstance[] = [];
  const open = new Map<string, { inst: NumberInstance; sig: number[]; key: string }>();
  rec.states.forEach((st, k) => {
    const next = rec.states[k + 1];
    const prev = rec.states[k - 1];
    const until = next ? next.startWallClockMs : st.endWallClockMs;
    const at = st.startWallClockMs + Math.min(JUDGE_AFTER_MS, Math.max(0, until - st.startWallClockMs) / 2);
    if (!truth.inRun(at)) {
      open.clear();
      return;
    }
    const gapBeforeMs = prev ? st.startWallClockMs - prev.endWallClockMs : 0;
    for (const o of st.fields) {
      const t = truth.fieldAt(at, o.field);
      if (!t) continue;
      const only = t.acceptable[0] as string;
      let category: NumberCategory;
      if (!t.strict) category = "transition";
      else if (t.covered) category = "covered";
      else if (only === "empty") category = "empty";
      else if (!t.numeric) category = "nonNumeric";
      else category = "readable";
      const answer = answerOf(o);
      let outcome: NumberOutcome;
      if (category === "readable") {
        const exact = answer === only && o.amount?.minorUnits === t.amount;
        outcome = exact ? "correct" : answer === null ? "declined" : "wrong";
      } else if (category === "transition") outcome = answer !== null && !t.acceptable.includes(answer) ? "wrong" : answer ? "correct" : "declined";
      else outcome = answer === null ? "correct" : "wrong";
      const key = `${category}|${t.acceptable.join(",")}|${t.near}`;
      const p = open.get(o.field);
      if (p && p.key === key && sigDiff(p.sig, o.sig) < 4) {
        const inst = p.inst;
        inst.lastFrame = st.lastFrame;
        inst.frames += st.frameCount;
        inst.states++;
        if (SEVERITY[outcome] > SEVERITY[inst.outcome] || (outcome === inst.outcome && inst.state === "unknown" && o.state === "empty" && category === "covered"))
          Object.assign(inst, pick(o, outcome, gapBeforeMs));
        p.sig = o.sig;
        continue;
      }
      const inst: NumberInstance = {
        recording: recordingName, handId: t.handId, field: o.field, kind: kindOf(o.field), street: t.street, category, truth: t.acceptable, near: t.near, occlusionMode: t.occlusionMode,
        ...pick(o, outcome, gapBeforeMs), firstFrame: st.firstFrame, lastFrame: st.lastFrame, frames: st.frameCount, states: 1,
      };
      out.push(inst);
      open.set(o.field, { inst, sig: o.sig, key });
    }
  });
  return out;
}

function pick(o: NumbersOutput["states"][number]["fields"][number], outcome: NumberOutcome, gapBeforeMs: number) {
  return {
    outcome, answer: answerOf(o), state: o.state, reason: o.reason, confidence: o.confidence, minScore: o.minScore, minMargin: o.minMargin,
    centerOffset: o.centerOffset, gapBeforeMs,
  };
}

export type NumberRate = { k: number; n: number; rate: number | null; wilson95: [number, number]; handBootstrap95: [number, number] };
export function numberRate<T extends NumberInstance>(items: T[], num: (i: T) => boolean, den: (i: T) => boolean): NumberRate {
  const d = items.filter(den);
  const k = d.filter(num).length;
  // clusterBootstrap only needs recording and handId.
  const boot = clusterBootstrap(items as never, num as never, den as never);
  return { k, n: d.length, rate: d.length ? k / d.length : null, wilson95: wilson(k, d.length), handBootstrap95: boot };
}

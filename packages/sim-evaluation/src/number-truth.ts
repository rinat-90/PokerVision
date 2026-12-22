// Ground truth for amount fields at a given capture time. Evaluation only: the
// recognition engine never sees any of this. Same timing policy as cards
// (card-truth.ts): around a state change both values are acceptable, and an
// amount that changed is fading in for fadeMs + 60 ms.
import { AMBIGUOUS_AFTER_MS, AMBIGUOUS_BEFORE_MS, loadRunTruth, type RunTruth } from "./card-truth";

export type TruthField = {
  field: string;
  kind: "pot" | "stack" | "bet";
  text: string;
  amount: number | null;
  covered: boolean;
  occlusion: { field: string; mode: string; rect: number[] } | null;
};

export type FieldTruth = {
  /** Texts the field may legitimately show ("empty" when it is not drawn). */
  acceptable: string[];
  /** One value, no state change, fade or occluder change nearby. */
  strict: boolean;
  /** The amount's digits are (partly) covered: unreadable by design. */
  covered: boolean;
  /** An occluder sits next to the amount without touching it. */
  near: boolean;
  /** How the amount is covered (all, left, right), or null. */
  occlusionMode: string | null;
  /** The amount is numeric (false for "All-in"). */
  numeric: boolean;
  amount: number | null;
  kind: "pot" | "stack" | "bet" | null;
  stateId: number;
  handId: string;
  street: string;
};

export function fieldMap(state: { numberFields?: TruthField[] }): Map<string, TruthField> {
  return new Map((state.numberFields ?? []).map((f) => [f.field, f]));
}

/** All field ids the recognizer reports for the simulator layout. */
export const ALL_FIELDS = [
  "pot-main", "pot-side-1", "pot-side-2", "pot-side-3", "pot-side-4", "pot-total",
  ...Array.from({ length: 6 }, (_, s) => [`seat-${s}-stack`, `seat-${s}-bet`]).flat(),
];

export const kindOf = (field: string): "pot" | "stack" | "bet" => (field.startsWith("pot") ? "pot" : field.endsWith("stack") ? "stack" : "bet");

export class NumberTimeline {
  private maps: Map<string, TruthField>[];
  constructor(readonly run: RunTruth) {
    this.maps = run.states.map((s) => fieldMap(s as unknown as { numberFields?: TruthField[] }));
  }
  static load(runDir: string): NumberTimeline {
    return new NumberTimeline(loadRunTruth(runDir));
  }

  get money(): string {
    return this.run.manifest.options?.money ?? "chips";
  }

  stateIndexAt(ms: number): number {
    let lo = 0;
    let hi = this.run.states.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if ((this.run.states[mid] as { wallClockMs: number }).wallClockMs <= ms) {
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

  private value(i: number, field: string): string {
    return (this.maps[i] as Map<string, TruthField>).get(field)?.text ?? "empty";
  }

  fieldAt(ms: number, field: string): FieldTruth | null {
    const k = this.stateIndexAt(ms);
    if (k < 0) return null;
    const cur = this.run.states[k] as { wallClockMs: number };
    const candidates = [k];
    const next = this.run.states[k + 1] as { wallClockMs: number } | undefined;
    if (next && next.wallClockMs - ms < AMBIGUOUS_BEFORE_MS) candidates.push(k + 1);
    if (ms - cur.wallClockMs < AMBIGUOUS_AFTER_MS && k > 0) candidates.push(k - 1);
    const acceptable = [...new Set(candidates.map((i) => this.value(i, field)))];
    const prevValue = k > 0 ? this.value(k - 1, field) : "empty";
    const curValue = this.value(k, field);
    // Changed amounts fade in (bets and amounts that appear or change).
    const fading = this.run.fadeMs > 0 && curValue !== prevValue && curValue !== "empty" && ms - cur.wallClockMs < this.run.fadeMs + 60;
    if (fading && !acceptable.includes(prevValue)) acceptable.push(prevValue);
    const fields = candidates.map((i) => (this.maps[i] as Map<string, TruthField>).get(field));
    const occKeys = new Set(fields.map((f) => JSON.stringify(f?.occlusion ? [f.occlusion.mode] : null)));
    const shownIndex = candidates.includes(k + 1) ? k + 1 : k;
    const shown = this.run.states[shownIndex] as unknown as { stateId: number; handId: string; visible: { street: string } };
    const f = (this.maps[k] as Map<string, TruthField>).get(field);
    return {
      acceptable,
      strict: acceptable.length === 1 && !fading && occKeys.size === 1,
      covered: fields.some((x) => x?.covered === true),
      near: fields.some((x) => x?.occlusion?.mode === "near"),
      occlusionMode: fields.find((x) => x?.covered)?.occlusion?.mode ?? null,
      numeric: f ? f.amount !== null : false,
      amount: f?.amount ?? null,
      kind: f?.kind ?? null,
      stateId: shown.stateId,
      handId: shown.handId,
      street: shown.visible.street,
    };
  }

  /** Truth fields of a state index (for template building). */
  fieldsOf(i: number): Map<string, TruthField> {
    return this.maps[i] as Map<string, TruthField>;
  }
}

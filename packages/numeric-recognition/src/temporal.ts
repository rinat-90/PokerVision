// Amount history across a recording: when each field's reading changes, with
// timestamps. Unknown readings stay unknown; nothing is carried over or filled in.
export type AmountEventType = "appeared" | "changed" | "becameUnknown" | "cleared";
export type AmountEvent = {
  field: string;
  kind: string;
  type: AmountEventType;
  stateIndex: number;
  frame: number;
  wallClockMs: number;
  /** Previous and new readings: amount text, "unknown" or "empty". */
  from: string;
  to: string;
  reason: string | null;
};
/** A reading that returns to its previous value within a short time (A -> B -> A): reported, not corrected. */
export type AmountFlicker = { field: string; frame: number; wallClockMs: number; values: [string, string, string]; durationMs: number };
export type AmountTimeline = { events: AmountEvent[]; flickers: AmountFlicker[] };

type StepField = { field: string; kind: string; state: string; amount: { text: string } | null; reason: string | null };
type Step = { index: number; firstFrame: number; startWallClockMs: number; fields: StepField[] };

export const FLICKER_MS = 400;

const reading = (f: StepField) => (f.state === "read" && f.amount ? f.amount.text : f.state === "empty" ? "empty" : "unknown");

export function trackAmounts(steps: Step[]): AmountTimeline {
  const events: AmountEvent[] = [];
  const flickers: AmountFlicker[] = [];
  const last = new Map<string, { value: string; since: number; before: string }>();
  for (const s of steps)
    for (const f of s.fields) {
      const value = reading(f);
      const prev = last.get(f.field);
      const from = prev?.value ?? "empty";
      if (value === from) continue;
      if (prev && value === prev.before && from !== "unknown" && value !== "unknown" && s.startWallClockMs - prev.since < FLICKER_MS)
        flickers.push({ field: f.field, frame: s.firstFrame, wallClockMs: s.startWallClockMs, values: [prev.before, from, value], durationMs: s.startWallClockMs - prev.since });
      const type: AmountEventType = value === "unknown" ? "becameUnknown" : value === "empty" ? "cleared" : from === "empty" ? "appeared" : "changed";
      events.push({ field: f.field, kind: f.kind, type, stateIndex: s.index, frame: s.firstFrame, wallClockMs: s.startWallClockMs, from, to: value, reason: f.reason });
      last.set(f.field, { value, since: s.startWallClockMs, before: from });
    }
  return { events, flickers };
}

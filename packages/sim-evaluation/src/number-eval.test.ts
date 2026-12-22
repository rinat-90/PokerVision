import { describe, expect, it } from "vitest";
import type { NumbersOutput } from "@poker-vision/numeric-recognition";
import type { RunTruth } from "./card-truth";
import { evaluateNumbers } from "./number-eval";
import { NumberTimeline, type TruthField } from "./number-truth";

const vis = { board: [], seats: [], street: "preflop", heroSeat: 0 };
const field = (f: string, text: string, amount: number | null, extra: Partial<TruthField> = {}): TruthField =>
  ({ field: f, kind: f.startsWith("pot") ? "pot" : f.endsWith("stack") ? "stack" : "bet", text, amount, rect: [0, 0, 1, 1], covered: false, occlusion: null, ...extra }) as TruthField;
const run = {
  fadeMs: 0,
  runEndMs: 10_000,
  manifest: { options: { money: "chips" } },
  states: [
    { stateId: 0, handId: "h1", type: "deal", wallClockMs: 1000, visible: vis, numberFields: [field("seat-0-stack", "1,000", 1000), field("pot-main", "0", 0)] },
    {
      stateId: 1, handId: "h1", type: "bet", wallClockMs: 2000, visible: vis,
      numberFields: [field("seat-0-stack", "950", 950, { covered: true, occlusion: { field: "seat-0-stack", mode: "right", rect: [0, 0, 1, 1] } }), field("seat-0-bet", "50", 50), field("pot-main", "0", 0)],
    },
  ],
} as unknown as RunTruth;

type F = { state: "read" | "unknown" | "empty"; text?: string; minor?: number; reason?: string };
function rec(states: { start: number; fields: Record<string, F>; sig?: number }[]): NumbersOutput {
  return {
    states: states.map((s, i) => ({
      index: i, firstFrame: i, lastFrame: i, frameCount: 1, startPtsSec: 0, startWallClockMs: s.start, endWallClockMs: s.start, processingMs: 0,
      fields: Object.entries(s.fields).map(([id, f]) => ({
        field: id, kind: id.startsWith("pot") ? "pot" : id.endsWith("stack") ? "stack" : "bet", line: id, rect: [0, 0, 1, 1], textBox: null,
        state: f.state, amount: f.state === "read" ? { text: f.text, minorUnits: f.minor, scale: 0, format: "chips" } : null, text: f.text ?? null,
        reason: f.reason ?? null, glyphs: [], minScore: null, minMargin: null, centerOffset: null, confidence: null, lineMs: 0, sig: [s.sig ?? i * 50],
      })),
    })),
  } as unknown as NumbersOutput;
}

describe("amount evaluation", () => {
  const truth = new NumberTimeline(run);

  it("needs the exact text and the exact integer value", () => {
    const inst = evaluateNumbers(rec([{ start: 1100, fields: { "seat-0-stack": { state: "read", text: "1,000", minor: 1000 }, "pot-main": { state: "read", text: "0", minor: 0 } } }]), truth, "x");
    expect(inst.map((i) => [i.field, i.category, i.outcome])).toEqual([
      ["seat-0-stack", "readable", "correct"],
      ["pot-main", "readable", "correct"],
    ]);
    const wrong = evaluateNumbers(rec([{ start: 1100, fields: { "seat-0-stack": { state: "read", text: "1,000", minor: 100 } } }]), truth, "x");
    expect(wrong[0]?.outcome).toBe("wrong");
  });

  it("counts a declined readable amount and keeps a visible zero apart from empty", () => {
    const inst = evaluateNumbers(rec([{ start: 1100, fields: { "pot-main": { state: "unknown", reason: "unclearGlyph" }, "seat-0-bet": { state: "empty" } } }]), truth, "x");
    expect(inst.find((i) => i.field === "pot-main")).toMatchObject({ category: "readable", outcome: "declined" });
    expect(inst.find((i) => i.field === "seat-0-bet")).toMatchObject({ category: "empty", outcome: "correct" });
    // Reading "0" where nothing is drawn is a false positive.
    const fp = evaluateNumbers(rec([{ start: 1100, fields: { "seat-0-bet": { state: "read", text: "0", minor: 0 } } }]), truth, "x");
    expect(fp[0]).toMatchObject({ category: "empty", outcome: "wrong" });
  });

  it("covered amounts: unknown is correct, a value is wrong, and the state is kept for strict F4", () => {
    const ok = evaluateNumbers(rec([{ start: 2500, fields: { "seat-0-stack": { state: "unknown", reason: "offCenter" } } }]), truth, "x");
    expect(ok[0]).toMatchObject({ category: "covered", outcome: "correct", state: "unknown", occlusionMode: "right" });
    const empty = evaluateNumbers(rec([{ start: 2500, fields: { "seat-0-stack": { state: "empty" } } }]), truth, "x");
    expect(empty[0]).toMatchObject({ category: "covered", state: "empty" });
    const read = evaluateNumbers(rec([{ start: 2500, fields: { "seat-0-stack": { state: "read", text: "95", minor: 95 } } }]), truth, "x");
    expect(read[0]).toMatchObject({ category: "covered", outcome: "wrong" });
  });

  it("near a change both values are acceptable but not strict", () => {
    const inst = evaluateNumbers(rec([{ start: 1950, fields: { "seat-0-bet": { state: "read", text: "50", minor: 50 } } }]), truth, "x");
    expect(inst[0]).toMatchObject({ category: "transition", outcome: "correct" });
  });

  it("repeated views with the same truth and pixels count once, with the worst outcome", () => {
    const same = evaluateNumbers(
      rec([
        { start: 1100, sig: 7, fields: { "pot-main": { state: "read", text: "0", minor: 0 } } },
        { start: 1300, sig: 7, fields: { "pot-main": { state: "unknown", reason: "unclearGlyph" } } },
      ]),
      truth,
      "x",
    );
    expect(same.map((i) => [i.outcome, i.states])).toEqual([["declined", 2]]);
    const changed = evaluateNumbers(
      rec([
        { start: 1100, sig: 7, fields: { "pot-main": { state: "read", text: "0", minor: 0 } } },
        { start: 1300, sig: 90, fields: { "pot-main": { state: "unknown", reason: "unclearGlyph" } } },
      ]),
      truth,
      "x",
    );
    expect(changed.map((i) => i.outcome)).toEqual(["correct", "declined"]);
  });
});

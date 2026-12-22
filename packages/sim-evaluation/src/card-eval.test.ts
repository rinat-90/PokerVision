import { describe, expect, it } from "vitest";
import type { RecognitionOutput } from "@poker-vision/card-recognition";
import { TruthTimeline, type RunTruth } from "./card-truth";
import { evaluate, wilson } from "./card-eval";

const seats = (hero: unknown) => [{ seat: 0, cards: hero }, null, null, null, null, null];
const vis = (board: unknown[], hero: unknown) => ({ board, seats: seats(hero), street: "flop", heroSeat: 0 });
const AH = { rank: "A", suit: "hearts" };
const run: RunTruth = {
  fadeMs: 0,
  runEndMs: 10_000,
  manifest: {},
  states: [
    { stateId: 0, handId: "h1", type: "deal", wallClockMs: 1000, visible: vis([], [AH, "back"]) },
    { stateId: 1, handId: "h1", type: "board", wallClockMs: 2000, visible: vis([{ rank: "T", suit: "spades" }], [AH, "back"]), occlusions: [{ slot: "seat-0-card-1", coversIndex: true }] },
  ],
};

function rec(states: { start: number; slots: Record<string, string | null> }[]): RecognitionOutput {
  return {
    states: states.map((s, i) => ({
      index: i, firstFrame: i, lastFrame: i, frameCount: 1, startPtsSec: 0, startWallClockMs: s.start, endWallClockMs: s.start, duplicates: [], processingMs: 0,
      slots: Object.entries(s.slots).map(([slot, card]) => ({
        slot, card, state: card === "back" ? "faceDown" : card === "" ? "empty" : "faceUp", rect: [0, 0, 1, 1], size: "large", sig: [i * 50],
        rank: null, suit: null, rankScore: null, rankMargin: null, suitScore: null, suitMargin: null, confidence: null, reason: null, candidate: card,
      })).map((o) => ({ ...o, card: o.card === "back" || o.card === "" ? null : o.card })),
    })),
  } as unknown as RecognitionOutput;
}

describe("card truth timeline", () => {
  const t = new TruthTimeline(run);
  it("is strict inside a state and ambiguous next to a change", () => {
    expect(t.slotAt(1500, "board-0")).toMatchObject({ acceptable: ["empty"], strict: true });
    expect(t.slotAt(1950, "board-0")?.strict).toBe(false);
    expect(t.slotAt(1950, "board-0")?.acceptable.sort()).toEqual(["Ts", "empty"]);
    expect(t.slotAt(2500, "seat-0-card-1")).toMatchObject({ acceptable: ["back"], indexCovered: true });
  });
});

describe("card evaluation", () => {
  it("classifies outcomes and judges a static state at mid-span", () => {
    const r = rec([
      { start: 1010, slots: { "seat-0-card-0": "Ah", "board-0": "" } }, // right at the change, but static until 2000
      { start: 2010, slots: { "seat-0-card-0": null, "board-0": "Ts" } },
      { start: 2600, slots: { "seat-0-card-0": "Kh", "board-0": "Ts" } },
    ]);
    const inst = evaluate(r, new TruthTimeline(run), "x");
    const hero = inst.filter((i) => i.slot === "seat-0-card-0");
    expect(hero.map((i) => [i.category, i.outcome])).toEqual([
      ["readable", "correct"],
      ["readable", "declined"],
      ["readable", "wrong"],
    ]);
    expect(inst.find((i) => i.slot === "board-0")).toMatchObject({ category: "empty", outcome: "correct" });
  });
  it("wilson interval brackets the rate", () => {
    const [lo, hi] = wilson(3000, 3000);
    expect(hi).toBe(1);
    expect(lo).toBeGreaterThan(0.998);
  });
});

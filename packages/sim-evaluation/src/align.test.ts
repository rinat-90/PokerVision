import { describe, expect, it } from "vitest";
import { alignStates, type FrameLine, type TruthLine } from "./align.js";

const truth = (ms: number[]): TruthLine[] =>
  ms.map((wallClockMs, stateId) => ({ stateId, handId: "h", type: "action", description: "", wallClockMs, visible: {} }));
const frames = (ms: number[]): FrameLine[] => ms.map((wallClockMs, frame) => ({ frame, ptsSec: frame / 30, wallClockMs }));

describe("alignStates", () => {
  it("assigns frames to the state on screen, starting slightly before the paint report", () => {
    const r = alignStates(frames([700, 1000, 1950, 2500, 3100]), truth([1000, 2000, 3000]), 4000);
    expect(r.states.map((s) => s.frames)).toEqual([[1], [2, 3], [4]]);
    expect(r.framesBeforeFirstState).toBe(1);
    expect(r.statesWithoutFrames).toEqual([]);
    expect(r.recordingCoversRun).toBe(true);
  });

  it("reports states that no frame shows", () => {
    const r = alignStates(frames([1000, 3100]), truth([1000, 2000, 3000]), 4000);
    expect(r.statesWithoutFrames).toEqual([1]);
    expect(r.states[0]?.representative?.frame).toBe(0);
  });

  it("notices a recording that starts after the run", () => {
    expect(alignStates(frames([2500]), truth([1000, 2000]), 3000).recordingCoversRun).toBe(false);
  });
});

// Aligns recorded frames (frames.ndjson from PokerVision) with simulator
// ground-truth states (truth.ndjson) by wall-clock time. Evaluation only.

export type FrameLine = { frame: number; ptsSec: number; wallClockMs: number };
export type TruthLine = {
  stateId: number;
  handId: string;
  type: string;
  description: string;
  wallClockMs: number;
  visible: unknown;
};

export type StateAlignment = {
  stateId: number;
  handId: string;
  type: string;
  description: string;
  startMs: number;
  endMs: number;
  frames: number[];
  /** Frame chosen to represent the state: the last one inside its window. */
  representative: FrameLine | null;
};

export type AlignmentReport = {
  states: StateAlignment[];
  statesWithFrames: number;
  statesWithoutFrames: number[];
  framesBeforeFirstState: number;
  framesAfterLastState: number;
  recordingCoversRun: boolean;
};

/**
 * A state is on screen from its paint time until the next state's paint time.
 * The renderer reports "painted" up to two display frames after the change, so
 * windows start `leadMs` early.
 */
export function alignStates(frames: FrameLine[], truth: TruthLine[], runEndMs: number | null, leadMs = 100): AlignmentReport {
  const states = truth.map((t, i): StateAlignment => {
    const startMs = t.wallClockMs - leadMs;
    const next = truth[i + 1];
    const endMs = (next ? next.wallClockMs : (runEndMs ?? t.wallClockMs + 60_000)) - leadMs;
    const inside = frames.filter((f) => f.wallClockMs >= startMs && f.wallClockMs < endMs);
    return {
      stateId: t.stateId,
      handId: t.handId,
      type: t.type,
      description: t.description,
      startMs,
      endMs,
      frames: inside.map((f) => f.frame),
      representative: inside.at(-1) ?? null,
    };
  });
  const first = states[0]?.startMs ?? 0;
  const last = states.at(-1)?.endMs ?? 0;
  const firstFrame = frames[0]?.wallClockMs ?? Number.POSITIVE_INFINITY;
  const lastFrame = frames.at(-1)?.wallClockMs ?? Number.NEGATIVE_INFINITY;
  return {
    states,
    statesWithFrames: states.filter((s) => s.frames.length > 0).length,
    statesWithoutFrames: states.filter((s) => s.frames.length === 0).map((s) => s.stateId),
    framesBeforeFirstState: frames.filter((f) => f.wallClockMs < first).length,
    framesAfterLastState: frames.filter((f) => f.wallClockMs >= last).length,
    recordingCoversRun: firstFrame <= first + 2 * 100 && lastFrame >= (states.at(-1)?.startMs ?? 0),
  };
}

export function parseNdjson<T>(text: string): T[] {
  return text
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as T);
}

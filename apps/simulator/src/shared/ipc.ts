// The renderer only ever receives the *visible* table state. Hidden cards and
// ground truth stay in the main process.
import type { VisibleState } from "@poker-vision/sim-core";
import type { Occlusion } from "./layout";
import type { MoneyFormat, NumberOcclusion, NumberOcclusionMode } from "./money";

export const IPC = {
  state: "sim:state",
  painted: "sim:painted",
  start: "sim:start",
} as const;

export type RenderMessage = {
  stateId: number;
  visible: VisibleState;
  /** Waiting screen before the run starts (not a ground-truth state). */
  waiting: boolean;
  /** Boxes drawn over parts of cards (dataset option). */
  occlusions: Occlusion[];
  /** Fade-in time for cards that were not on the table in the previous state (0 = none). */
  fadeMs: number;
  /** How amounts are written. */
  money: MoneyFormat;
  /** Occluders over amount fields (dataset option); the renderer places them from the measured text. */
  numberOcclusions: NumberOcclusion[];
  /** Blur over the whole table, CSS px (dataset option; 0 = none). */
  blurPx: number;
};

/** [x, y, w, h] in CSS px of the 1280x800 page. */
export type RectTuple = [number, number, number, number];
export type PlacedNumberOcclusion = { field: string; mode: NumberOcclusionMode; rect: RectTuple };
export type PaintedMessage = {
  stateId: number;
  wallClockMs: number;
  /** Measured text box of every amount field. */
  fieldRects?: Record<string, RectTuple>;
  numberOcclusions?: PlacedNumberOcclusion[];
};

const MODES: readonly string[] = ["all", "left", "right", "near"];
function rectTuple(v: unknown): RectTuple | null {
  if (!Array.isArray(v) || v.length !== 4) return null;
  if (!v.every((n) => typeof n === "number" && Number.isFinite(n) && Math.abs(n) < 5000)) return null;
  return [v[0], v[1], v[2], v[3]] as RectTuple;
}

export type SimulatorApi = {
  onState(handler: (message: RenderMessage) => void): void;
  painted(message: PaintedMessage): void;
  start(): void;
};

export function parsePainted(value: unknown, expectedStateId: number, now: number): PaintedMessage | null {
  if (typeof value !== "object" || value === null) return null;
  const { stateId, wallClockMs, fieldRects, numberOcclusions } = value as Record<string, unknown>;
  if (stateId !== expectedStateId) return null;
  if (typeof wallClockMs !== "number" || !Number.isFinite(wallClockMs) || Math.abs(wallClockMs - now) > 5000) return null;
  const out: PaintedMessage = { stateId, wallClockMs };
  if (fieldRects !== undefined) {
    if (typeof fieldRects !== "object" || fieldRects === null) return null;
    const rects: Record<string, RectTuple> = {};
    for (const [k, v] of Object.entries(fieldRects)) {
      const r = rectTuple(v);
      if (!/^(pot-(total|main|side-\d)|seat-[0-5]-(stack|bet))$/.test(k) || !r) return null;
      rects[k] = r;
    }
    out.fieldRects = rects;
  }
  if (numberOcclusions !== undefined) {
    if (!Array.isArray(numberOcclusions) || numberOcclusions.length > 8) return null;
    const placed: PlacedNumberOcclusion[] = [];
    for (const o of numberOcclusions as unknown[]) {
      const { field, mode, rect } = (o ?? {}) as Record<string, unknown>;
      const r = rectTuple(rect);
      if (typeof field !== "string" || typeof mode !== "string" || !MODES.includes(mode) || !r) return null;
      placed.push({ field, mode: mode as NumberOcclusionMode, rect: r });
    }
    out.numberOcclusions = placed;
  }
  return out;
}

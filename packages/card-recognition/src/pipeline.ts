// Recording -> structured recognition output. Reads only the recording and its
// frame timestamps. Near-identical consecutive frames form one visual state and
// are recognised once.
import { thumbnail, maxAbsDiff, crop } from "./image";
import { decodeFrames, readFrameTimes } from "./frames";
import { calibrate, loadProfile, type Calibration, type LayoutProfile } from "./layout";
import { recognizeFrame, type SlotObservation } from "./recognize";
import { loadTemplates, type TemplateSet } from "./templates";
import { trackTemporal, type TemporalResult, type TimedStep } from "./temporal";

export const OUTPUT_VERSION = 1;

export type CompactSlot = Omit<SlotObservation, "metrics" | "rect"> & {
  rect: [number, number, number, number];
  /** 8x6 grey thumbnail of the region, to tell repeated views apart without pixels. */
  sig: number[];
};
export type VisualState = {
  index: number;
  firstFrame: number;
  lastFrame: number;
  frameCount: number;
  startPtsSec: number;
  startWallClockMs: number;
  endWallClockMs: number;
  slots: CompactSlot[];
  duplicates: string[];
  processingMs: number;
};
export type RecognitionOutput = {
  version: number;
  recording: string;
  profile: string;
  templates: { source: string; createdAt: string; thresholds: TemplateSet["thresholds"] };
  createdAt: string;
  frameCount: number;
  calibration: Calibration | null;
  states: VisualState[];
  temporal: TemporalResult;
  performance: {
    wallMs: number;
    decodeAndRecognizeMs: number;
    framesPerSecond: number;
    recognitionMsPerState: { mean: number; p50: number; p95: number; max: number };
    cpuUserMs: number;
    cpuSystemMs: number;
    peakRssMb: number;
  };
};

/**
 * A frame starts a new visual state when any cell of a 160x100 grey thumbnail
 * differs from the state's FIRST frame by more than this (0-255 scale). Chained
 * comparison against the previous frame would let a slow fade drift unnoticed.
 */
const SAME_STATE_MAX_DIFF = 3;

export async function recognizeRecording(
  recording: string,
  options: { profile?: LayoutProfile; templates?: TemplateSet; onProgress?: (done: number, total: number) => void } = {},
): Promise<RecognitionOutput> {
  const profile = options.profile ?? loadProfile();
  const templates = options.templates ?? loadTemplates(profile.id);
  const total = readFrameTimes(recording).length;
  const t0 = performance.now();
  const cpu0 = process.cpuUsage();
  let peakRss = process.memoryUsage().rss;
  let cal: Calibration | null = null;
  let stateThumb: Float32Array | null = null;
  const states: VisualState[] = [];
  let done = 0;
  await decodeFrames(recording, (f) => {
    done++;
    if (done % 50 === 0) {
      peakRss = Math.max(peakRss, process.memoryUsage().rss);
      options.onProgress?.(done, total);
    }
    const thumb = thumbnail(f.image, 160, 100);
    const last = states.at(-1);
    if (last && stateThumb && maxAbsDiff(thumb, stateThumb) <= SAME_STATE_MAX_DIFF) {
      last.lastFrame = f.frame;
      last.frameCount++;
      last.endWallClockMs = f.wallClockMs;
      return;
    }
    stateThumb = thumb;
    const s0 = performance.now();
    cal ??= calibrate(profile, f.image);
    const r = recognizeFrame(f.image, profile, templates, cal);
    const slots = r.slots.map((o): CompactSlot => {
      const { metrics: _m, rect, ...rest } = o;
      return {
        ...rest,
        rect: [Math.round(rect.x), Math.round(rect.y), Math.round(rect.w), Math.round(rect.h)],
        sig: Array.from(thumbnail(crop(f.image, rect), 8, 6), (v) => Math.round(v)),
        rankScore: round(o.rankScore), rankMargin: round(o.rankMargin), suitScore: round(o.suitScore), suitMargin: round(o.suitMargin), confidence: round(o.confidence),
      };
    });
    states.push({
      index: states.length, firstFrame: f.frame, lastFrame: f.frame, frameCount: 1, startPtsSec: f.ptsSec,
      startWallClockMs: f.wallClockMs, endWallClockMs: f.wallClockMs, slots, duplicates: r.duplicates, processingMs: performance.now() - s0,
    });
  });
  const steps: TimedStep[] = states.map((s) => ({
    stateIndex: s.index, firstFrame: s.firstFrame, wallClockMs: s.startWallClockMs, ptsSec: s.startPtsSec,
    slots: Object.fromEntries(s.slots.map((o) => [o.slot, { state: o.state, card: o.card, size: o.size }])),
  }));
  const temporal = trackTemporal(
    steps,
    states.filter((s) => s.duplicates.length).map((s) => ({ wallClockMs: s.startWallClockMs, frame: s.firstFrame, cards: s.duplicates })),
  );
  const wallMs = performance.now() - t0;
  const cpu = process.cpuUsage(cpu0);
  const times = states.map((s) => s.processingMs).sort((a, b) => a - b);
  const q = (p: number) => times[Math.min(times.length - 1, Math.floor(p * times.length))] ?? 0;
  return {
    version: OUTPUT_VERSION,
    recording,
    profile: profile.id,
    templates: { source: templates.source, createdAt: templates.createdAt, thresholds: templates.thresholds },
    createdAt: new Date().toISOString(),
    frameCount: total,
    calibration: cal,
    states,
    temporal,
    performance: {
      wallMs, decodeAndRecognizeMs: wallMs, framesPerSecond: total / (wallMs / 1000),
      recognitionMsPerState: { mean: times.reduce((a, b) => a + b, 0) / Math.max(1, times.length), p50: q(0.5), p95: q(0.95), max: times.at(-1) ?? 0 },
      cpuUserMs: cpu.user / 1000, cpuSystemMs: cpu.system / 1000, peakRssMb: Math.max(peakRss, process.memoryUsage().rss) / 1048576,
    },
  };
}

const round = (v: number | null) => (v === null ? null : Math.round(v * 1000) / 1000);

export function outputPath(recording: string): string {
  return recording.replace(/\.mov$|\.mp4$/i, ".cards.json");
}

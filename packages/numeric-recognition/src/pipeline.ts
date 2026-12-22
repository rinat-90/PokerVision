// Recording -> structured amount observations. Reads only the recording and
// its frame timestamps. Near-identical consecutive frames form one visual
// state (same rule as card recognition) and are read once.
import { crop, decodeFrames, maxAbsDiff, readFrameTimes, thumbnail, type Calibration } from "@poker-vision/card-recognition";
import { calibrateNumbers, loadNumberProfile, type NumberProfile } from "./profile";
import type { FieldObservation } from "./recognize";
import { templateRecognizer, type AmountRecognizer } from "./recognizer";
import { loadNumberTemplates, type NumberTemplateSet } from "./templates";
import { trackAmounts, type AmountTimeline } from "./temporal";

export const NUMBERS_OUTPUT_VERSION = 1;
/** Same visual-state rule as card recognition: any 160x100 thumbnail cell differing by more than this from the state's first frame. */
export const SAME_STATE_MAX_DIFF = 3;

export type CompactField = Omit<FieldObservation, "glyphs"> & {
  glyphs: { label: string; score: number; margin: number; runnerUp: string | null }[];
  /** 8x3 grey thumbnail of the region, to tell repeated views apart without pixels. */
  sig: number[];
};
export type NumberState = {
  index: number;
  firstFrame: number;
  lastFrame: number;
  frameCount: number;
  startPtsSec: number;
  startWallClockMs: number;
  endWallClockMs: number;
  fields: CompactField[];
  processingMs: number;
};
export type NumbersOutput = {
  version: number;
  recording: string;
  profile: string;
  /** Which reader produced the observations (AmountRecognizer.id). */
  recognizer: string;
  templates: { source: string; createdAt: string; thresholds: NumberTemplateSet["thresholds"] };
  createdAt: string;
  frameCount: number;
  calibration: Calibration | null;
  states: NumberState[];
  timeline: AmountTimeline;
  performance: {
    wallMs: number;
    framesPerSecond: number;
    recognitionMsPerState: { mean: number; p50: number; p95: number; max: number };
    cpuUserMs: number;
    cpuSystemMs: number;
    peakRssMb: number;
  };
};

const r3 = (v: number | null) => (v === null ? null : Math.round(v * 1000) / 1000);

export async function recognizeNumbersRecording(
  recording: string,
  options: { profile?: NumberProfile; templates?: NumberTemplateSet; recognizer?: AmountRecognizer; onProgress?: (done: number, total: number) => void } = {},
): Promise<NumbersOutput> {
  const profile = options.profile ?? loadNumberProfile();
  const templates = options.templates ?? loadNumberTemplates();
  const recognizer = options.recognizer ?? templateRecognizer(profile, templates);
  const total = readFrameTimes(recording).length;
  const t0 = performance.now();
  const cpu0 = process.cpuUsage();
  let peakRss = process.memoryUsage().rss;
  let cal: Calibration | null = null;
  let stateThumb: Float32Array | null = null;
  const states: NumberState[] = [];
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
    cal ??= calibrateNumbers(profile, f.image);
    const fields = recognizer.recognizeFrame(f.image, cal).map(
      (o): CompactField => ({
        ...o,
        glyphs: o.glyphs.map((g) => ({ label: g.label, score: r3(g.score) as number, margin: r3(g.margin) as number, runnerUp: g.runnerUp })),
        minScore: r3(o.minScore),
        minMargin: r3(o.minMargin),
        centerOffset: r3(o.centerOffset),
        confidence: r3(o.confidence),
        lineMs: r3(o.lineMs) as number,
        sig: Array.from(thumbnail(crop(f.image, { x: o.rect[0], y: o.rect[1], w: o.rect[2], h: o.rect[3] }), 8, 3), (v) => Math.round(v)),
      }),
    );
    states.push({
      index: states.length, firstFrame: f.frame, lastFrame: f.frame, frameCount: 1, startPtsSec: f.ptsSec,
      startWallClockMs: f.wallClockMs, endWallClockMs: f.wallClockMs, fields, processingMs: performance.now() - s0,
    });
  });
  const timeline = trackAmounts(states);
  const wallMs = performance.now() - t0;
  const cpu = process.cpuUsage(cpu0);
  const times = states.map((s) => s.processingMs).sort((a, b) => a - b);
  const q = (p: number) => times[Math.min(times.length - 1, Math.floor(p * times.length))] ?? 0;
  return {
    version: NUMBERS_OUTPUT_VERSION,
    recording,
    profile: profile.id,
    recognizer: recognizer.id,
    templates: { source: templates.source, createdAt: templates.createdAt, thresholds: templates.thresholds },
    createdAt: new Date().toISOString(),
    frameCount: total,
    calibration: cal,
    states,
    timeline,
    performance: {
      wallMs, framesPerSecond: total / (wallMs / 1000),
      recognitionMsPerState: { mean: times.reduce((a, b) => a + b, 0) / Math.max(1, times.length), p50: q(0.5), p95: q(0.95), max: times.at(-1) ?? 0 },
      cpuUserMs: cpu.user / 1000, cpuSystemMs: cpu.system / 1000, peakRssMb: Math.max(peakRss, process.memoryUsage().rss) / 1048576,
    },
  };
}

export function numbersOutputPath(recording: string): string {
  return recording.replace(/\.mov$|\.mp4$/i, ".numbers.json");
}

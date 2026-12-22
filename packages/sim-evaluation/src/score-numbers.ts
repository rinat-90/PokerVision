// Amount recognition benchmark (pot, stack, bet), by default on the HELD-OUT
// split of numbers-v1 (never used for templates or thresholds).
//   pnpm numbers:score [--root DIR] [--split heldout|calibration] [--reuse] [--templates file.json]
// Or one recording against its simulator run (demonstration comparison):
//   pnpm numbers:score --recording <recording.mov> --run <run folder> [--reuse]
import { execSync } from "node:child_process";
import { cpus, totalmem } from "node:os";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { crop, decodeFrame, encodePng } from "@poker-vision/card-recognition";
import {
  loadNumberProfile, loadNumberTemplates, numbersOutputPath, recognizeNumbersRecording, type NumbersOutput,
} from "@poker-vision/numeric-recognition";
import { DEFAULT_NUMBERS_DATASET, listSplit } from "./dataset";
import { evaluateNumbers, numberRate, type NumberInstance } from "./number-eval";
import { NumberTimeline } from "./number-truth";

const args = process.argv.slice(2);
const opt = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const root = opt("--root") ?? DEFAULT_NUMBERS_DATASET;
const split = opt("--split") ?? "heldout";
const reuse = args.includes("--reuse");
const cwd = process.env.INIT_CWD ?? process.cwd();
const single = opt("--recording");
const singleRun = opt("--run");
if (single && !singleRun) throw new Error("--recording needs --run <simulator run folder>");
const items = single
  ? [{ split: "single", name: basename(single).replace(/\.mov$/, ""), recording: resolve(cwd, single), runDir: resolve(cwd, singleRun as string) }]
  : listSplit(root, split);
if (!items.length) throw new Error(`No recordings in ${root}/${split}`);
const profile = loadNumberProfile();
const templatesPath = opt("--templates");
const templates = loadNumberTemplates(templatesPath);
const outDir = single
  ? join(dirname((items[0] as { recording: string }).recording), `${(items[0] as { name: string }).name}.number-score`)
  : join(root, `report-${split}`);
mkdirSync(join(outDir, "failures"), { recursive: true });

type Spec = { money?: string; zoom?: number; blur?: number; load?: number };
type Tagged = NumberInstance & { money: string; zoom: number; blur: number; load: boolean };
const all: Tagged[] = [];
const perf: (NumbersOutput["performance"] & { recording: string; frames: number; states: number; width: number; height: number; durationSec: number })[] = [];
const lineMs: Record<string, number[]> = { pot: [], stack: [], bet: [] };
const timelines: { recording: string; events: number; flickers: NumbersOutput["timeline"]["flickers"] }[] = [];
for (const item of items) {
  const path = numbersOutputPath(item.recording);
  let rec: NumbersOutput;
  if (reuse && existsSync(path)) rec = JSON.parse(readFileSync(path, "utf8"));
  else {
    rec = await recognizeNumbersRecording(item.recording, { profile, templates });
    writeFileSync(path, `${JSON.stringify(rec)}\n`);
  }
  const truth = NumberTimeline.load(item.runDir);
  const specPath = join(dirname(item.recording), "spec.json");
  const spec: Spec = existsSync(specPath) ? JSON.parse(readFileSync(specPath, "utf8")) : (truth.run.manifest.options ?? {});
  const tags = { money: spec.money ?? truth.money, zoom: spec.zoom ?? 1, blur: spec.blur ?? (spec as { blurPx?: number }).blurPx ?? 0, load: (spec.load ?? 0) > 0 };
  const inst = evaluateNumbers(rec, truth, item.name).map((i) => ({ ...i, ...tags }));
  all.push(...inst);
  for (const s of rec.states) {
    const seen = new Set<string>();
    for (const f of s.fields) if (!seen.has(f.line)) (seen.add(f.line), lineMs[f.kind]?.push(f.lineMs));
  }
  const meta = JSON.parse(readFileSync(item.recording.replace(/\.mov$/, ".json"), "utf8"));
  perf.push({ ...rec.performance, recording: item.name, frames: rec.frameCount, states: rec.states.length, width: meta.result.width, height: meta.result.height, durationSec: meta.result.durationSec });
  timelines.push({ recording: item.name, events: rec.timeline.events.length, flickers: rec.timeline.flickers });
  console.log(`${item.name}: ${inst.length} instances, ${inst.filter((i) => i.outcome === "wrong").length} wrong, ${inst.filter((i) => i.category === "readable" && i.outcome === "declined").length} declined`);
}

const KINDS = ["pot", "stack", "bet"] as const;
const MIN_N = 2000;
const MIN_COVERED = 500;
const readable = (i: Tagged) => i.category === "readable";
const truthOf = (i: Tagged) => i.truth[0] as string;
const pct = (v: number[], p: number) => {
  const s = [...v].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0;
};

function perKind(kind: (typeof KINDS)[number]) {
  const of = (i: Tagged) => i.kind === kind;
  const r = all.filter((i) => of(i) && readable(i));
  const f3 = numberRate(all, (i) => i.outcome === "correct", (i) => of(i) && readable(i));
  const times = lineMs[kind] ?? [];
  return {
    F3: { target: `>= 98% exact, n >= ${MIN_N} readable`, ...f3, sampleOk: f3.n >= MIN_N, met: f3.n >= MIN_N && (f3.rate ?? 0) >= 0.98 },
    readable: r.length,
    exact: r.filter((i) => i.outcome === "correct").length,
    incorrect: r.filter((i) => i.outcome === "wrong").length,
    declined: r.filter((i) => i.outcome === "declined").length,
    wrongRate: numberRate(all, (i) => i.outcome === "wrong", (i) => of(i) && readable(i)),
    declinedRate: numberRate(all, (i) => i.outcome === "declined", (i) => of(i) && readable(i)),
    coverage: numberRate(all, (i) => i.answer !== null, (i) => of(i) && readable(i)),
    conditionalAccuracy: numberRate(all, (i) => i.outcome === "correct", (i) => of(i) && readable(i) && i.answer !== null),
    covered: numberRate(all, (i) => i.state === "unknown", (i) => of(i) && i.category === "covered"),
    coveredReportedEmpty: numberRate(all, (i) => i.state === "empty", (i) => of(i) && i.category === "covered"),
    falsePositives: {
      covered: numberRate(all, (i) => i.answer !== null, (i) => of(i) && i.category === "covered"),
      empty: numberRate(all, (i) => i.answer !== null, (i) => of(i) && i.category === "empty"),
      nonNumeric: numberRate(all, (i) => i.answer !== null, (i) => of(i) && i.category === "nonNumeric"),
      transitionWrong: numberRate(all, (i) => i.outcome === "wrong", (i) => of(i) && i.category === "transition"),
    },
    lineLatencyMs: { mean: times.reduce((a, b) => a + b, 0) / Math.max(1, times.length), p50: pct(times, 0.5), p95: pct(times, 0.95), max: Math.max(0, ...times) },
  };
}

function breakdown(key: (i: Tagged) => string, filter: (i: Tagged) => boolean = () => true) {
  const m: Record<string, { readable: number; correct: number; wrong: number; declined: number; exactRate: number | null }> = {};
  for (const i of all.filter((x) => readable(x) && filter(x))) {
    const g = (m[key(i)] ??= { readable: 0, correct: 0, wrong: 0, declined: 0, exactRate: null });
    g.readable++;
    if (i.outcome === "correct") g.correct++;
    else if (i.outcome === "wrong") g.wrong++;
    else g.declined++;
  }
  for (const g of Object.values(m)) g.exactRate = g.readable ? g.correct / g.readable : null;
  return Object.fromEntries(Object.entries(m).sort());
}

const bins = [0, 0.25, 0.5, 0.75, 0.9, 1.0001];
const confidenceCalibration = bins.slice(0, -1).map((lo, b) => {
  const hi = bins[b + 1] as number;
  const inBin = all.filter((i) => readable(i) && i.answer !== null && (i.confidence ?? 0) >= lo && (i.confidence ?? 0) < hi);
  return { confidence: `${lo}-${Math.min(1, hi)}`, answers: inBin.length, exact: inBin.filter((i) => i.outcome === "correct").length };
});
// F4 is strict: a covered amount must be reported as unknown; "empty" would claim there is no amount.
const covered = numberRate(all, (i) => i.state === "unknown", (i) => i.category === "covered");
const fabricated = numberRate(all, (i) => i.answer !== null, (i) => i.category === "covered");
const kinds = Object.fromEntries(KINDS.map((k) => [k, perKind(k)]));
const hands = new Set(all.map((i) => `${i.recording}/${i.handId}`)).size;
const report = {
  createdAt: new Date().toISOString(),
  split: single ? "single" : split,
  recordings: items.map((i) => i.name),
  hands,
  templates: { source: templates.source, createdAt: templates.createdAt, thresholds: templates.thresholds, file: templatesPath ?? "bundled" },
  note: "Simulator recordings only. Says nothing about accuracy on any real poker client.",
  instancesByCategory: Object.fromEntries(["readable", "covered", "nonNumeric", "empty", "transition"].map((c) => [c, all.filter((i) => i.category === c).length])),
  instancesByKindAndCategory: Object.fromEntries(KINDS.map((k) => [k, Object.fromEntries(["readable", "covered", "nonNumeric", "empty", "transition"].map((c) => [c, all.filter((i) => i.kind === k && i.category === c).length]))])),
  framesRepresented: all.reduce((a, i) => a + i.frames, 0),
  gates: {
    ...Object.fromEntries(KINDS.map((k) => [`F3-${k}`, (kinds[k] as ReturnType<typeof perKind>).F3])),
    F4: {
      target: `100% covered amounts reported unknown (no value, not empty), n >= ${MIN_COVERED}`, ...covered, fabricatedValues: fabricated,
      sampleOk: covered.n >= MIN_COVERED, met: covered.n >= MIN_COVERED && covered.k === covered.n,
    },
  },
  byKind: kinds,
  byField: breakdown((i) => i.field),
  byMoney: breakdown((i) => `${i.kind}/${i.money}`),
  byZoom: breakdown((i) => `${i.kind}/zoom-${i.zoom}`),
  byBlur: breakdown((i) => `${i.kind}/blur-${i.blur}`),
  byLoad: breakdown((i) => `${i.kind}/${i.load ? "cpu-load" : "no-load"}`),
  byStreet: breakdown((i) => `${i.kind}/${i.street}`),
  byLength: breakdown((i) => `${i.kind}/${truthOf(i).replace(/[^0-9]/g, "").length}-digits`),
  zeroValues: breakdown((i) => `${i.kind}/${/^\$?0(\.00)?$/.test(truthOf(i)) ? "zero" : "non-zero"}`),
  nearOccluder: breakdown((i) => `${i.kind}/${i.near ? "occluder-beside" : "none"}`),
  afterCaptureGap: breakdown((i) => `${i.kind}/${i.gapBeforeMs > 250 ? "after-gap>250ms" : "regular"}`),
  coveredByKind: Object.fromEntries(KINDS.map((k) => [k, numberRate(all, (i) => i.state === "unknown", (i) => i.kind === k && i.category === "covered")])),
  coveredByMode: Object.fromEntries(["all", "left", "right"].map((m) => [m, numberRate(all, (i) => i.state === "unknown", (i) => i.category === "covered" && i.occlusionMode === m)])),
  declineReasons: all.filter((i) => readable(i) && i.outcome === "declined").reduce<Record<string, number>>((m, i) => ((m[i.reason ?? "empty"] = (m[i.reason ?? "empty"] ?? 0) + 1), m), {}),
  unknownReasonsCovered: all.filter((i) => i.category === "covered").reduce<Record<string, number>>((m, i) => {
    const k = i.state === "unknown" ? (i.reason ?? "unknown") : i.state === "read" ? "READ A VALUE" : "REPORTED EMPTY";
    m[k] = (m[k] ?? 0) + 1;
    return m;
  }, {}),
  confidenceCalibration,
  performance: {
    machine: { cpu: cpus()[0]?.model, cores: cpus().length, memoryGb: Math.round(totalmem() / 2 ** 30), os: execSync("sw_vers -productVersion").toString().trim() },
    totalFrames: perf.reduce((a, p) => a + p.frames, 0),
    totalStates: perf.reduce((a, p) => a + p.states, 0),
    totalVideoSec: perf.reduce((a, p) => a + p.durationSec, 0),
    totalWallSec: perf.reduce((a, p) => a + p.wallMs, 0) / 1000,
    framesPerSecond: perf.reduce((a, p) => a + p.frames, 0) / (perf.reduce((a, p) => a + p.wallMs, 0) / 1000),
    realTimeFactor: perf.reduce((a, p) => a + p.durationSec, 0) / (perf.reduce((a, p) => a + p.wallMs, 0) / 1000),
    cpuSecPerVideoMinute: (perf.reduce((a, p) => a + p.cpuUserMs + p.cpuSystemMs, 0) / 1000) / (perf.reduce((a, p) => a + p.durationSec, 0) / 60),
    peakRssMb: Math.max(...perf.map((p) => p.peakRssMb)),
    recognitionMsPerState: { meanOfMeans: perf.reduce((a, p) => a + p.recognitionMsPerState.mean, 0) / perf.length, worstP95: Math.max(...perf.map((p) => p.recognitionMsPerState.p95)), max: Math.max(...perf.map((p) => p.recognitionMsPerState.max)) },
    perRecording: perf,
    note: "Single process, ffmpeg decoding included in wall time; CPU is the node process only (ffmpeg excluded).",
  },
  timeline: { events: timelines.reduce((a, t) => a + t.events, 0), flickers: timelines.flatMap((t) => t.flickers.map((f) => ({ recording: t.recording, ...f }))) },
  failureExamples: [] as unknown[],
};

// Crops of failures: every wrong answer, and up to 40 declined readable amounts.
const failures = [...all.filter((i) => i.outcome === "wrong"), ...all.filter((i) => readable(i) && i.outcome === "declined").slice(0, 40)];
for (const [n, i] of failures.entries()) {
  const item = items.find((x) => x.name === i.recording);
  if (!item) continue;
  const rec: NumbersOutput = JSON.parse(readFileSync(numbersOutputPath(item.recording), "utf8"));
  const st = rec.states.find((s) => s.firstFrame === i.firstFrame || (s.firstFrame <= i.firstFrame && s.lastFrame >= i.firstFrame));
  const f = st?.fields.find((x) => x.field === i.field);
  const file = `${i.outcome}-${i.recording}-f${i.firstFrame}-${i.field}.png`;
  if (f && n < 120) {
    const frame = await decodeFrame(item.recording, i.firstFrame);
    const pad = 20;
    const r = { x: Math.max(0, f.rect[0] - pad), y: Math.max(0, f.rect[1] - pad), w: f.rect[2] + 2 * pad, h: f.rect[3] + 2 * pad };
    writeFileSync(join(outDir, "failures", file), await encodePng(crop(frame.image, r)));
  }
  report.failureExamples.push({ ...i, crop: `failures/${file}` });
}

writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(join(outDir, "instances.ndjson"), all.map((i) => JSON.stringify(i)).join("\n") + "\n");
const fmt = (r: { k: number; n: number; rate: number | null; wilson95: [number, number] }) =>
  `${((r.rate ?? 0) * 100).toFixed(3)}% (${r.k}/${r.n}) [Wilson ${(r.wilson95[0] * 100).toFixed(2)}%-${(r.wilson95[1] * 100).toFixed(2)}%]`;
console.log(`\n${single ? "single recording (demo; sample-size targets cannot be met)" : split}: ${items.length} recordings, ${hands} hands, ${all.length} instances ${JSON.stringify(report.instancesByCategory)}`);
for (const k of KINDS) {
  const r = kinds[k] as ReturnType<typeof perKind>;
  console.log(`F3 ${k.padEnd(5)} exact ${fmt(r.F3)} ${r.F3.met ? "MET" : "NOT MET"}; wrong ${r.incorrect}, declined ${r.declined}, covered->unknown ${fmt(r.covered)}`);
}
console.log(`F4 covered unknown ${fmt(covered)} ${report.gates.F4.met ? "MET" : "NOT MET"}; fabricated values ${fabricated.k}/${fabricated.n}`);
console.log(`speed ${report.performance.framesPerSecond.toFixed(1)} frames/s (${report.performance.realTimeFactor.toFixed(1)}x real time), peak RSS ${report.performance.peakRssMb.toFixed(0)} MB`);
console.log(`report: ${join(outDir, "report.json")}`);

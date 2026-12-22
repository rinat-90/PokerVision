// Card recognition benchmark on the HELD-OUT split (never used for templates or thresholds).
//   pnpm cards:score [--root DIR] [--split heldout] [--reuse]
// Or one recording against its simulator run (demo comparison):
//   pnpm cards:score --recording <recording.mov> --run <run folder> [--reuse]
import { cpus, totalmem } from "node:os";
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { crop, decodeFrame, encodePng, loadProfile, loadTemplates, outputPath, recognizeRecording, type RecognitionOutput } from "@poker-vision/card-recognition";
import { DEFAULT_DATASET, listSplit } from "./dataset";
import { loadRunTruth, TruthTimeline } from "./card-truth";
import { evaluate, rate, type Instance } from "./card-eval";

const args = process.argv.slice(2);
const opt = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const root = opt("--root") ?? DEFAULT_DATASET;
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
const profile = loadProfile();
const templates = loadTemplates(profile.id);
const outDir = single ? join(dirname((items[0] as { recording: string }).recording), `${(items[0] as { name: string }).name}.card-score`) : join(root, `report-${split}`);
mkdirSync(join(outDir, "failures"), { recursive: true });

const all: Instance[] = [];
const perf: (RecognitionOutput["performance"] & { recording: string; frames: number; states: number; width: number; height: number; durationSec: number })[] = [];
const temporal: { recording: string; events: number; contradictions: RecognitionOutput["temporal"]["contradictions"] }[] = [];
for (const item of items) {
  const path = outputPath(item.recording);
  let rec: RecognitionOutput;
  if (reuse && existsSync(path)) rec = JSON.parse(readFileSync(path, "utf8"));
  else {
    rec = await recognizeRecording(item.recording, { profile, templates });
    writeFileSync(path, `${JSON.stringify(rec)}\n`);
  }
  const inst = evaluate(rec, new TruthTimeline(loadRunTruth(item.runDir)), item.name);
  all.push(...inst);
  const meta = JSON.parse(readFileSync(item.recording.replace(/\.mov$/, ".json"), "utf8"));
  perf.push({ ...rec.performance, recording: item.name, frames: rec.frameCount, states: rec.states.length, width: meta.result.width, height: meta.result.height, durationSec: meta.result.durationSec });
  temporal.push({ recording: item.name, events: rec.temporal.events.length, contradictions: rec.temporal.contradictions });
  console.log(`${item.name}: ${inst.length} instances, ${inst.filter((i) => i.outcome === "wrong").length} wrong`);
}

const readable = (i: Instance) => i.category === "readable";
const answered = (i: Instance) => readable(i) && i.answer !== null;
const truthCard = (i: Instance) => i.truth[0] as string;
const noIdentity = (i: Instance) => i.category !== "readable";
const group = (key: (i: Instance) => string) => {
  const m: Record<string, { readable: number; correct: number; declined: number; wrong: number; accuracy: number | null; coverage: number | null }> = {};
  for (const i of all.filter(readable)) {
    const k = key(i);
    const g = (m[k] ??= { readable: 0, correct: 0, declined: 0, wrong: 0, accuracy: null, coverage: null });
    g.readable++;
    g[i.outcome]++;
  }
  for (const g of Object.values(m)) {
    g.accuracy = g.correct + g.wrong ? g.correct / (g.correct + g.wrong) : null;
    g.coverage = g.readable ? (g.correct + g.wrong) / g.readable : null;
  }
  return m;
};
const bins = [0, 0.25, 0.5, 0.75, 0.9, 1.0001];
const calibration = bins.slice(0, -1).map((lo, b) => {
  const hi = bins[b + 1] as number;
  const inBin = all.filter((i) => readable(i) && i.candidate && (i.confidence ?? 0) >= lo && (i.confidence ?? 0) < hi);
  const ok = inBin.filter((i) => i.candidate === truthCard(i)).length;
  return { confidence: `${lo}-${Math.min(1, hi)}`, candidates: inBin.length, candidateAccuracy: inBin.length ? ok / inBin.length : null, accepted: inBin.filter((i) => i.answer).length };
});
const cards = group((i) => truthCard(i));
const perCardMin = Math.min(...Object.values(cards).map((c) => c.readable));
const f1 = rate(all, (i) => i.answer === truthCard(i), answered);
const f2 = rate(all, (i) => i.answer === null, readable);
const f4 = rate(all, (i) => i.answer === null, (i) => i.category === "masked");
const hands = new Set(all.map((i) => `${i.recording}/${i.handId}`)).size;
const sum = (k: keyof (typeof perf)[number]) => perf.reduce((a, p) => a + (p[k] as number), 0);
const hw = (() => {
  try {
    return { chip: execSync("sysctl -n machdep.cpu.brand_string").toString().trim(), macOS: execSync("sw_vers -productVersion").toString().trim(), cores: cpus().length, memoryGb: Math.round(totalmem() / 2 ** 30) };
  } catch {
    return null;
  }
})();
const report = {
  createdAt: new Date().toISOString(),
  split: single ? "single recording (demo, not a benchmark: sample-size targets do not apply)" : split,
  recordings: items.map((i) => i.name),
  hands,
  templates: { source: templates.source, createdAt: templates.createdAt, thresholds: templates.thresholds },
  note: "Simulator recordings only. Not evidence of accuracy on any real poker client.",
  instancesByCategory: Object.fromEntries(["readable", "masked", "faceDown", "empty", "transition"].map((c) => [c, all.filter((i) => i.category === c).length])),
  partlyCoveredReadable: all.filter((i) => readable(i) && i.partlyCovered).length,
  framesRepresented: all.reduce((a, i) => a + i.frames, 0),
  targets: {
    F1: { target: ">= 99.9% conditional accuracy, n >= 3000", ...f1, sampleOk: f1.n >= 3000, met: f1.n >= 3000 && (f1.rate ?? 0) >= 0.999 },
    F2: { target: "<= 1% declined readable cards, n >= 3000", ...f2, sampleOk: f2.n >= 3000, met: f2.n >= 3000 && (f2.rate ?? 1) <= 0.01 },
    F4: { target: "100% masked index regions unknown, n >= 500", ...f4, sampleOk: f4.n >= 500, met: f4.n >= 500 && f4.k === f4.n },
    perCardSample: { target: ">= 25 readable instances per card", min: perCardMin, cardsSeen: Object.keys(cards).length, met: perCardMin >= 25 && Object.keys(cards).length === 52 },
  },
  metrics: {
    cardIdentityAccuracy: f1,
    rankAccuracy: rate(all, (i) => i.answer?.[0] === truthCard(i)[0], answered),
    suitAccuracy: rate(all, (i) => i.answer?.[1] === truthCard(i)[1], answered),
    coverage: rate(all, (i) => i.answer !== null, readable),
    unknownRateReadable: f2,
    falsePositiveRate: rate(all, (i) => i.outcome === "wrong", noIdentity),
    falsePositivesByCategory: Object.fromEntries(["masked", "faceDown", "empty", "transition"].map((c) => [c, rate(all, (i) => i.outcome === "wrong", (i) => i.category === c)])),
    candidateAccuracyBeforeRejection: rate(all, (i) => i.candidate === truthCard(i), (i) => readable(i) && i.candidate !== null),
  },
  byCard: cards,
  byPosition: group((i) => i.position),
  byStreet: group((i) => i.street),
  partlyCovered: group((i) => (i.partlyCovered ? "lower part covered" : "fully visible")),
  confidenceCalibration: calibration,
  performance: {
    hardware: hw,
    capture: { resolution: [...new Set(perf.map((p) => `${p.width}x${p.height}`))], encoder: "H.264 AVAssetWriter, variable frame rate, max 30 fps" },
    totalFrames: sum("frames"),
    totalVisualStates: sum("states"),
    recordedSeconds: sum("durationSec"),
    processingSeconds: sum("wallMs") / 1000,
    framesPerSecond: sum("frames") / (sum("wallMs") / 1000),
    realTimeFactor: sum("durationSec") / (sum("wallMs") / 1000),
    recognitionMsPerVisualState: { meanOfMeans: perf.reduce((a, p) => a + p.recognitionMsPerState.mean, 0) / perf.length, worstP95: Math.max(...perf.map((p) => p.recognitionMsPerState.p95)), max: Math.max(...perf.map((p) => p.recognitionMsPerState.max)) },
    cpuSecondsPerRecordedMinute: ((sum("cpuUserMs") + sum("cpuSystemMs")) / 1000) / (sum("durationSec") / 60),
    peakRssMb: Math.max(...perf.map((p) => p.peakRssMb)),
    note: "CPU includes the node process only; ffmpeg decoding runs in a child process and is excluded from cpu figures but included in wall time.",
    perRecording: perf,
  },
  temporal: { events: temporal.reduce((a, t) => a + t.events, 0), contradictions: temporal.flatMap((t) => t.contradictions.map((c) => ({ recording: t.recording, ...c }))) },
};

// Failure examples: every wrong answer, and up to 40 declined readable cards.
const wrong = all.filter((i) => i.outcome === "wrong");
const declined = all.filter((i) => readable(i) && i.outcome === "declined").slice(0, 40);
const examples = [];
for (const [kind, list] of [["wrong", wrong.slice(0, 60)], ["declined", declined]] as const)
  for (const i of list) {
    const item = items.find((x) => x.name === i.recording);
    if (!item) continue;
    const rec: RecognitionOutput = JSON.parse(readFileSync(outputPath(item.recording), "utf8"));
    const st = rec.states.find((s) => s.firstFrame === i.firstFrame);
    const slot = st?.slots.find((s) => s.slot === i.slot);
    if (!slot) continue;
    const f = await decodeFrame(item.recording, i.firstFrame);
    const [x, y, w, h] = slot.rect;
    const file = `${kind}-${i.recording}-f${i.firstFrame}-${i.slot}.png`;
    writeFileSync(join(outDir, "failures", file), await encodePng(crop(f.image, { x: x - 16, y: y - 16, w: w + 32, h: h + 32 })));
    examples.push({ kind, file, ...i });
  }
writeFileSync(join(outDir, "report.json"), `${JSON.stringify({ ...report, failureExamples: examples }, null, 2)}\n`);
writeFileSync(join(outDir, "instances.ndjson"), all.map((i) => JSON.stringify(i)).join("\n") + "\n");
const pct = (v: number | null) => (v === null ? "n/a" : `${(v * 100).toFixed(3)}%`);
const ci = (r: { wilson95: [number, number]; handBootstrap95: [number, number] }) => `Wilson ${pct(r.wilson95[0])}–${pct(r.wilson95[1])}; hand bootstrap ${pct(r.handBootstrap95[0])}–${pct(r.handBootstrap95[1])}`;
const t = report.targets;
console.log(`\n${single ? "single recording (demo; sample-size targets cannot be met)" : split}: ${items.length} recordings, ${hands} hands, ${all.length} instances ${JSON.stringify(report.instancesByCategory)}`);
console.log(`F1 accuracy ${pct(f1.rate)} (${f1.k}/${f1.n}) ${t.F1.met ? "MET" : "NOT MET"}  [${ci(f1)}]`);
console.log(`F2 declined ${pct(f2.rate)} (${f2.k}/${f2.n}) ${t.F2.met ? "MET" : "NOT MET"}  [${ci(f2)}]`);
console.log(`F4 masked unknown ${pct(f4.rate)} (${f4.k}/${f4.n}) ${t.F4.met ? "MET" : "NOT MET"}`);
console.log(`per-card min ${perCardMin} over ${Object.keys(cards).length} cards; false positives ${report.metrics.falsePositiveRate.k}/${report.metrics.falsePositiveRate.n}`);
console.log(`speed ${report.performance.framesPerSecond.toFixed(1)} frames/s (${report.performance.realTimeFactor.toFixed(1)}x real time), peak RSS ${report.performance.peakRssMb.toFixed(0)} MB`);
console.log(`report: ${join(outDir, "report.json")}`);

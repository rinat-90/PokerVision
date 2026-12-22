// Calibrates the amount rejection thresholds on the CALIBRATION split only.
//   pnpm numbers:calibrate [--root DIR]
// Recognition runs with permissive thresholds; then, per glyph of readable
// amounts (labelled from ground truth), the same rule as for cards:
//   threshold = max(strongest wrong glyph + 0.02, weakest correct glyph - 0.05)
// for score and margin separately, and a centring tolerance just above the
// largest offset of a correctly read amount.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  loadNumberProfile, loadNumberTemplates, recognizeNumbersRecording, saveNumberTemplates, templateDir, type NumbersOutput,
} from "@poker-vision/numeric-recognition";
import { JUDGE_AFTER_MS } from "./card-eval";
import { DEFAULT_NUMBERS_DATASET, listSplit } from "./dataset";
import { NumberTimeline } from "./number-truth";

const args = process.argv.slice(2);
const root = args.includes("--root") ? (args[args.indexOf("--root") + 1] as string) : DEFAULT_NUMBERS_DATASET;
const templatesPath = args.includes("--templates") ? (args[args.indexOf("--templates") + 1] as string) : join(templateDir(), "sim-table-v1-numbers.json");
const items = listSplit(root, "calibration");
if (!items.length) throw new Error(`No calibration recordings in ${root}/calibration`);
const profile = loadNumberProfile();
const templates = loadNumberTemplates(templatesPath);
const permissive = { ...templates, thresholds: { ...templates.thresholds, minScore: -10, minMargin: -10, maxCenterOffset: 1e9 } };

const correct: { score: number; margin: number }[] = [];
const wrong: { score: number; margin: number; label: string; truth: string; field: string; recording: string; frame: number }[] = [];
const offsetsCorrect: number[] = [];
const coveredValid: { offset: number; field: string; recording: string; frame: number; text: string }[] = [];
let countMismatch = 0;
const mismatchWhy: Record<string, number> = {};
const mismatchExamples: { field: string; recording: string; frame: number; truth: string; read: string; state: string; reason: string | null }[] = [];
let samples = 0;
const seen = new Set<string>();

for (const item of items) {
  // Permissive outputs are kept next to the recording (--reuse) for inspection.
  const cache = item.recording.replace(/\.mov$/, ".numbers-permissive.json");
  const rec: NumbersOutput =
    args.includes("--reuse") && existsSync(cache) ? JSON.parse(readFileSync(cache, "utf8")) : await recognizeNumbersRecording(item.recording, { profile, templates: permissive });
  writeFileSync(cache, `${JSON.stringify(rec)}\n`);
  const truth = NumberTimeline.load(item.runDir);
  rec.states.forEach((st, k) => {
    const next = rec.states[k + 1];
    const until = next ? next.startWallClockMs : st.endWallClockMs;
    const at = st.startWallClockMs + Math.min(JUDGE_AFTER_MS, Math.max(0, until - st.startWallClockMs) / 2);
    if (!truth.inRun(at)) return;
    for (const f of st.fields) {
      const t = truth.fieldAt(at, f.field);
      if (!t || !t.strict) continue;
      const only = t.acceptable[0] as string;
      // One sample per field and table state (repeated frames are not re-counted).
      const key = `${item.name}|${t.stateId}|${f.field}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (t.covered) {
        if (f.state === "read" && f.centerOffset !== null) coveredValid.push({ offset: f.centerOffset, field: f.field, recording: item.name, frame: st.firstFrame, text: f.amount?.text ?? "" });
        continue;
      }
      if (only === "empty" || !t.numeric) continue;
      samples++;
      const labels = f.glyphs.map((g) => g.label).join("");
      if (f.glyphs.length !== only.length) {
        countMismatch++;
        const why = `${f.kind}/${f.state}/${f.reason ?? "-"}/${t.near ? "near" : "plain"}`;
        mismatchWhy[why] = (mismatchWhy[why] ?? 0) + 1;
        if (mismatchExamples.length < 60) mismatchExamples.push({ field: f.field, recording: item.name, frame: st.firstFrame, truth: only, read: labels, state: f.state, reason: f.reason });
        continue;
      }
      f.glyphs.forEach((g, i) => {
        if (g.label === only[i]) correct.push({ score: g.score, margin: g.margin });
        else wrong.push({ score: g.score, margin: g.margin, label: g.label, truth: only[i] as string, field: f.field, recording: item.name, frame: st.firstFrame });
      });
      if (labels === only && f.centerOffset !== null) offsetsCorrect.push(Math.abs(f.centerOffset));
    }
  });
  console.log(`${item.name}: ${rec.states.length} states`);
}

const min = (v: number[]) => (v.length ? Math.min(...v) : Number.NaN);
const max = (v: number[]) => (v.length ? Math.max(...v) : Number.NEGATIVE_INFINITY);
const round3 = (v: number) => Math.round(v * 1000) / 1000;
const minScore = round3(Math.max(max(wrong.map((w) => w.score)) + 0.02, min(correct.map((c) => c.score)) - 0.05));
const minMargin = round3(Math.max(max(wrong.map((w) => w.margin)) + 0.02, min(correct.map((c) => c.margin)) - 0.05));
const maxCenterOffset = round3(max(offsetsCorrect) + 0.5);
const thresholds = { ...templates.thresholds, minScore, minMargin, maxCenterOffset };
const coveredWouldPass = coveredValid.filter((c) => Math.abs(c.offset) <= maxCenterOffset);
const rejectedCorrect = correct.filter((c) => c.score < minScore || c.margin < minMargin).length;
const result = {
  createdAt: new Date().toISOString(),
  split: "calibration",
  recordings: items.map((i) => i.name),
  readableSamples: samples,
  glyphs: { correct: correct.length, wrong: wrong.length, countMismatch },
  countMismatchByKindStateReason: mismatchWhy,
  countMismatchExamples: mismatchExamples,
  weakestCorrect: { score: min(correct.map((c) => c.score)), margin: min(correct.map((c) => c.margin)) },
  strongestWrong: { score: max(wrong.map((w) => w.score)), margin: max(wrong.map((w) => w.margin)) },
  wrongExamples: wrong.slice(0, 30),
  correctGlyphsRejectedByThresholds: rejectedCorrect,
  centerOffset: { largestCorrect: max(offsetsCorrect), tolerance: maxCenterOffset },
  coveredParsedAmounts: coveredValid.length,
  coveredParsedWithinTolerance: coveredWouldPass.length,
  coveredParsedWithinToleranceExamples: coveredWouldPass.slice(0, 30),
  thresholds,
};
writeFileSync(join(root, "number-threshold-calibration.json"), `${JSON.stringify(result, null, 2)}\n`);
if (args.includes("--write")) saveNumberTemplates({ ...templates, thresholds }, templatesPath);
else console.log("(dry run: pass --write to store these thresholds in the template file)");
console.log(JSON.stringify({ ...result, wrongExamples: undefined, coveredParsedWithinToleranceExamples: undefined, countMismatchExamples: undefined }, null, 2));

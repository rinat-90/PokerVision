// Sets the rejection thresholds from the CALIBRATION split only.
// Runs recognition with no rejection, then sets, for rank and for suit:
//   threshold = max(lowest value that rejects every wrong candidate + safety,
//                   weakest correct candidate - safety)
// so anything less similar than the weakest correct calibration reading is
// declined, even when calibration showed no wrong candidates at all.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadProfile, loadTemplates, recognizeRecording, saveTemplates, templateDir, type Thresholds } from "@poker-vision/card-recognition";
import { DEFAULT_DATASET, listSplit } from "./dataset";
import { loadRunTruth, TruthTimeline } from "./card-truth";
import { evaluate, type Instance } from "./card-eval";

const SAFETY = 0.02;
const SAFETY_BELOW_GOOD = 0.05;
const round2 = (v: number) => Math.floor(v * 100) / 100;
const args = process.argv.slice(2);
const root = args.includes("--root") ? (args[args.indexOf("--root") + 1] as string) : DEFAULT_DATASET;
const items = listSplit(root, "calibration");
if (!items.length) throw new Error(`No calibration recordings in ${root}/calibration`);
const profile = loadProfile();
const templates = loadTemplates(profile.id);
const open = { ...templates, thresholds: { rank: { minScore: -10, minMargin: -10 }, suit: { minScore: -10, minMargin: -10 } } };

const all: Instance[] = [];
for (const item of items) {
  const rec = await recognizeRecording(item.recording, { profile, templates: open });
  const inst = evaluate(rec, new TruthTimeline(loadRunTruth(item.runDir)), item.name);
  all.push(...inst);
  console.log(`${item.name}: ${inst.length} instances`);
}
const withCand = all.filter((i) => i.candidate);
type P = { score: number; margin: number; good: boolean };
const points = (part: 0 | 1): P[] =>
  withCand.map((i) => {
    const c = i.candidate as string;
    const readable = i.category === "readable";
    const truthCard = readable ? (i.truth[0] as string) : null;
    const accepted = i.truth.includes(c);
    const good = readable ? c[part] === truthCard?.[part] : accepted;
    return part === 0
      ? { score: i.rankScore as number, margin: i.rankMargin as number, good }
      : { score: i.suitScore as number, margin: i.suitMargin as number, good };
  });

function choose(ps: P[]): { t: Thresholds; keptGood: number; good: number; bad: number; weakestGood: { score: number; margin: number }; fromNegatives: Thresholds } {
  const good = ps.filter((p) => p.good);
  const bad = ps.filter((p) => !p.good);
  let best: { t: Thresholds; keptGood: number } = { t: { minScore: 1, minMargin: 1 }, keptGood: -1 };
  for (let s = 0; s <= 100; s++)
    for (let m = 0; m <= 60; m++) {
      const t = { minScore: s / 100, minMargin: m / 100 };
      if (bad.some((p) => p.score >= t.minScore - SAFETY && p.margin >= t.minMargin - SAFETY)) continue;
      const kept = good.filter((p) => p.score >= t.minScore && p.margin >= t.minMargin).length;
      if (kept > best.keptGood || (kept === best.keptGood && t.minScore + t.minMargin < best.t.minScore + best.t.minMargin)) best = { t, keptGood: kept };
    }
  const min = (k: "score" | "margin") => Math.min(...good.map((p) => p[k]));
  const t = {
    minScore: round2(Math.max(best.t.minScore, min("score") - SAFETY_BELOW_GOOD)),
    minMargin: round2(Math.max(best.t.minMargin, min("margin") - SAFETY_BELOW_GOOD)),
  };
  const keptGood = good.filter((p) => p.score >= t.minScore && p.margin >= t.minMargin).length;
  return { t, keptGood, good: good.length, bad: bad.length, weakestGood: { score: min("score"), margin: min("margin") }, fromNegatives: best.t } as never;
}
const rank = choose(points(0));
const suit = choose(points(1));
templates.thresholds = { rank: rank.t, suit: suit.t };
saveTemplates(templates, join(templateDir(), `${profile.id}.json`));
const report = {
  createdAt: new Date().toISOString(),
  recordings: items.map((i) => i.name),
  instances: all.length,
  withCandidate: withCand.length,
  rank,
  suit,
  safety: { aboveWrong: SAFETY, belowWeakestCorrect: SAFETY_BELOW_GOOD },
};
writeFileSync(join(root, "threshold-calibration.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));

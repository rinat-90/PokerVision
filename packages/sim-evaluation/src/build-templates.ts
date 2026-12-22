// Builds labelled glyph templates from the TEMPLATE split only.
//   pnpm --filter @poker-vision/sim-evaluation build-templates [--root DIR]
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  calibrate, decodeFrames, glyphsForSlot, loadProfile, maxAbsDiff, saveTemplates, thumbnail, templateDir,
  type Calibration, type Exemplar, type RankLabel, type SuitLabel, type TemplateSet,
} from "@poker-vision/card-recognition";
import { DEFAULT_DATASET, listSplit } from "./dataset";
import { loadRunTruth, TruthTimeline } from "./card-truth";

const args = process.argv.slice(2);
const root = args.includes("--root") ? (args[args.indexOf("--root") + 1] as string) : DEFAULT_DATASET;
const items = listSplit(root, "templates");
if (!items.length) throw new Error(`No template recordings in ${root}/templates`);
const profile = loadProfile();

type Acc = { sum: Float64Array; aspect: number; n: number };
const acc = new Map<string, Acc>();
const add = (key: string, ink: Float32Array, aspect: number) => {
  let a = acc.get(key);
  if (!a) acc.set(key, (a = { sum: new Float64Array(ink.length), aspect: 0, n: 0 }));
  for (let i = 0; i < ink.length; i++) a.sum[i] = (a.sum[i] ?? 0) + (ink[i] ?? 0);
  a.aspect += aspect;
  a.n++;
};
const failures: { recording: string; frame: number; slot: string; truth: string; reason: string }[] = [];
let used = 0;
for (const item of items) {
  const truth = new TruthTimeline(loadRunTruth(item.runDir));
  let cal: Calibration | null = null;
  let prev: Float32Array | null = null;
  await decodeFrames(item.recording, (f) => {
    const th = thumbnail(f.image, 160, 100);
    if (prev && maxAbsDiff(th, prev) <= 3) return;
    prev = th;
    if (!truth.inRun(f.wallClockMs)) return;
    cal ??= calibrate(profile, f.image);
    for (const slot of [...Array(5).keys()].map((i) => `board-${i}`).concat([...Array(6).keys()].flatMap((s) => [`seat-${s}-card-0`, `seat-${s}-card-1`]))) {
      const t = truth.slotAt(f.wallClockMs, slot);
      const v = t?.acceptable[0];
      if (!t || !t.strict || t.indexCovered || t.partlyCovered || !v || v === "empty" || v === "back") continue;
      const { obs, glyphs } = glyphsForSlot(f.image, profile, cal, slot);
      if (!glyphs || !glyphs.ok) {
        failures.push({ recording: item.name, frame: f.frame, slot, truth: v, reason: glyphs ? glyphs.reason : `slot ${obs.state}` });
        continue;
      }
      add(`rank:${v[0]}:${obs.size}`, glyphs.rank.ink, glyphs.rank.aspect);
      add(`suit:${v[1]}:${obs.size}`, glyphs.suit.ink, glyphs.suit.aspect);
      used++;
    }
  });
  console.log(`${item.name}: ${used} glyph pairs so far, ${failures.length} extraction failures`);
}
const exemplars = (kind: "rank" | "suit") =>
  [...acc.entries()]
    .filter(([k]) => k.startsWith(`${kind}:`))
    .map(([k, a]) => ({ label: k.split(":")[1], aspect: a.aspect / a.n, ink: Array.from(a.sum, (v) => Math.round((v / a.n) * 1000) / 1000), samples: a.n }));
const set: TemplateSet = {
  profile: profile.id,
  createdAt: new Date().toISOString(),
  source: `${root}/templates (${items.map((i) => i.name).join(", ")})`,
  rank: exemplars("rank") as Exemplar<RankLabel>[],
  suit: exemplars("suit") as Exemplar<SuitLabel>[],
  // Placeholder until calibrate-thresholds runs on the calibration split.
  thresholds: { rank: { minScore: 0, minMargin: 0 }, suit: { minScore: 0, minMargin: 0 } },
};
const out = join(templateDir(), `${profile.id}.json`);
mkdirSync(dirname(out), { recursive: true });
saveTemplates(set, out);
writeFileSync(join(root, "template-build.json"), `${JSON.stringify({ used, failures, keys: [...acc.entries()].map(([k, a]) => [k, a.n]) }, null, 2)}\n`);
console.log(`templates: ${set.rank.length} rank and ${set.suit.length} suit exemplars from ${used} cards -> ${out}`);
console.log(`labels: ${[...acc.entries()].map(([k, a]) => `${k}=${a.n}`).join(" ")}`);
if (failures.length) console.log(`extraction failures (${failures.length}), first: ${JSON.stringify(failures.slice(0, 5))}`);

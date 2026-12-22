// Records a recognition dataset: real recordings of the simulator window,
// made with PokerVision's capture code, plus each run's ground truth.
//
//   node scripts/record-dataset.mjs [--plan cards-v1|numbers-v1] [--only <split>] [--root DIR]
//
// Splits are separated by recording (and therefore by hand):
//   templates   - glyph templates are built from these only
//   calibration - rejection thresholds are tuned on these only
//   heldout     - final evaluation; never used for templates or tuning
// Needs Screen Recording permission for Electron and an unlocked, awake screen.
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const args = process.argv.slice(2);
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const planName = arg("--plan") ?? "cards-v1";
const root = resolve(arg("--root") ?? join(homedir(), "Movies", "PokerVision", "datasets", planName));
const only = arg("--only");

const CARDS_COMMON = { hands: 15, delay: 500, fade: 250 };
const CARDS_PLAN = [
  ...[101, 102, 103].map((seed, i) => ({ split: "templates", seed, hero: [1, 3, 5][i], occlusions: 0.1, stacks: "10000" })),
  ...[201, 202, 203].map((seed, i) => ({ split: "calibration", seed, hero: [2, 4, 6][i], occlusions: 0.35, stacks: "10000" })),
  // Held-out: 20 recordings x 20 hands, so that F1/F2 (3,000 card instances) and
  // >= 25 instances per card are reachable without counting repeated frames.
  ...Array.from({ length: 20 }, (_, i) => ({
    split: "heldout",
    seed: 301 + i,
    hero: (i % 6) + 1,
    occlusions: 0.35,
    stacks: i % 2 ? "10000" : "6000,9000,12000,4000,15000,8000",
    hands: 20,
    delay: 400,
  })),
];

// numbers-v1: amounts (pot, stacks, bets). New seeds, independent of cards-v1.
// Every recording varies blinds, starting stacks, amount format, zoom and blur;
// one state in three has an amount covered, partly covered or with an occluder
// beside it. Some recordings run with CPU load to provoke late frames.
const NUMBERS_COMMON = { hands: 10, delay: 500, fade: 250, occlusions: 0.1, numberOcclusions: 0.35 };
const BLINDS = ["7/14", "25/50", "3/6", "60/120", "1/2", "15/30", "125/250", "5/10", "11/22", "40/80"];
function lcg(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}
/** Six starting stacks between 25 and 4,000 big blinds, with non-round digits. */
function stacksFor(seed, bb) {
  const r = lcg(seed * 7919);
  return Array.from({ length: 6 }, () => Math.round(bb * 25 * Math.pow(160, r())) + Math.floor(r() * bb)).join(",");
}
function numbersSpec(split, seed, i, extra) {
  const blinds = BLINDS[(seed * 3 + i) % BLINDS.length];
  const bb = Number(blinds.split("/")[1]);
  return { split, seed, hero: (i % 6) + 1, blinds, stacks: stacksFor(seed, bb), ...extra };
}
const NUMBERS_PLAN = [
  ...[
    ["chips", 1.0, 0], ["cents", 1.0, 0], ["chips", 0.9, 0.5], ["cents", 0.9, 0], ["chips", 1.1, 0], ["cents", 1.1, 0.5],
  ].map(([money, zoom, blur], i) => numbersSpec("templates", 501 + i, i, { money, zoom, blur })),
  ...[
    ["cents", 1.0, 0.5], ["chips", 1.0, 0.8], ["cents", 0.9, 0.8], ["chips", 0.9, 0], ["cents", 1.1, 0], ["chips", 1.1, 0.5],
  ].map(([money, zoom, blur], i) => numbersSpec("calibration", 601 + i, i, { money, zoom, blur, hands: 12, load: i === 3 ? 14 : 0 })),
  // Held-out: 20 recordings x 20 hands at the supported zooms, plus two at
  // zooms never seen in templates or calibration (0.95, 1.05), reported apart.
  ...Array.from({ length: 22 }, (_, i) =>
    numbersSpec("heldout", 701 + i, i, {
      money: i % 2 ? "cents" : "chips",
      zoom: i === 20 ? 0.95 : i === 21 ? 1.05 : [1.0, 0.9, 1.1][i % 3],
      blur: [0, 0.5, 0.8, 0][i % 4],
      hands: 20,
      load: i % 7 === 3 ? 14 : 0,
    }),
  ),
];

const PLANS = { "cards-v1": { common: CARDS_COMMON, plan: CARDS_PLAN }, "numbers-v1": { common: NUMBERS_COMMON, plan: NUMBERS_PLAN } };
if (!PLANS[planName]) throw new Error(`Unknown plan ${planName}`);
const { common, plan: PLAN } = PLANS[planName];

/** Busy processes that compete with capture for CPU (dataset condition "load"). */
function startLoad(n) {
  return Array.from({ length: n }, () => spawn(process.execPath, ["-e", "for(;;){}"], { stdio: "ignore" }));
}

function recordOne(spec) {
  const name = `seed-${spec.seed}`;
  const dir = join(root, spec.split, name);
  if (existsSync(join(dir, "recording.mov"))) {
    console.log(`skip ${spec.split}/${name} (exists)`);
    return Promise.resolve();
  }
  mkdirSync(dir, { recursive: true });
  const simArgs = [
    join(repo, "apps/simulator/scripts/launch.mjs"),
    "--seed", String(spec.seed), "--hands", String(spec.hands ?? common.hands), "--hero", String(spec.hero), "--stacks", spec.stacks,
    "--delay", String(spec.delay ?? common.delay), "--fade", String(common.fade), "--occlusions", String(spec.occlusions ?? common.occlusions),
    "--autostart", "7000", "--exit-when-done", "--out", join(dir, "run"),
  ];
  if (spec.blinds) simArgs.push("--blinds", spec.blinds);
  if (spec.money) simArgs.push("--money", spec.money);
  if (spec.zoom !== undefined) simArgs.push("--zoom", String(spec.zoom));
  if (spec.blur) simArgs.push("--blur", String(spec.blur));
  if (common.numberOcclusions) simArgs.push("--number-occlusions", String(spec.numberOcclusions ?? common.numberOcclusions));
  const load = spec.load ? startLoad(spec.load) : [];
  return new Promise((done, fail) => {
    const sim = spawn(process.execPath, simArgs, { stdio: ["ignore", "inherit", "inherit"] });
    setTimeout(() => {
      // The recording ends when the simulator closes its window after the last state.
      const rec = spawnSync(process.execPath, [join(repo, "apps/desktop/scripts/launch.mjs"), "verify", "window", "PokerVision Simulator", "3600"], {
        encoding: "utf8",
      });
      for (const p of load) p.kill();
      process.stdout.write(rec.stdout.split("\n").filter((l) => /window|video|mode/.test(l)).join("\n") + "\n");
      const report = JSON.parse(readFileSync(join(repo, "apps/desktop/dist/verify/report.json"), "utf8"));
      const video = report.window?.result?.videoPath;
      if (!video) return fail(new Error(`recording failed for ${spec.split}/${name}: ${report.error}`));
      for (const ext of [".mov", ".frames.ndjson", ".events.ndjson", ".json"]) {
        const src = video.replace(/\.mov$/, ext);
        if (existsSync(src)) copyFileSync(src, join(dir, `recording${ext}`));
      }
      writeFileSync(join(dir, "spec.json"), `${JSON.stringify({ ...common, ...spec, sourceRecording: basename(video) }, null, 2)}\n`);
      sim.on("exit", () => done());
      if (sim.exitCode !== null) done();
    }, 2500);
  });
}

mkdirSync(root, { recursive: true });
writeFileSync(join(root, "plan.json"), `${JSON.stringify({ common, plan: PLAN }, null, 2)}\n`);
for (const spec of PLAN) {
  if (only && spec.split !== only) continue;
  console.log(`recording ${spec.split}/seed-${spec.seed} ${JSON.stringify(spec)}`);
  await recordOne(spec);
}
console.log(`dataset: ${root}`);

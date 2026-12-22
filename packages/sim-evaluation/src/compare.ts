// Compares a PokerVision recording of the simulator with the run's ground truth.
//
//   pnpm sim:compare <recording.mov> <simulator run folder> [--out DIR]
//
// Writes DIR (default: <run folder>/comparison-<recording name>) with:
//   report.html   one recorded frame per table state, next to the truth for that state
//   report.json   alignment numbers and checks
//   frames/       the extracted frames (PNG, full resolution)
// Evaluation only: this tool reads ground truth; recognition code never may.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { HandHistory, ScenarioFile, VisibleState } from "@poker-vision/sim-core";
import { alignStates, parseNdjson, type FrameLine, type TruthLine } from "./align.js";

const args = process.argv.slice(2).filter((a) => a !== "--");
const outIndex = args.indexOf("--out");
const outArg = outIndex >= 0 ? args.splice(outIndex, 2)[1] : undefined;
const [videoArg, runArg] = args;
if (!videoArg || !runArg) {
  console.error("usage: pnpm sim:compare <recording.mov> <simulator run folder> [--out DIR]");
  process.exit(2);
}
// pnpm runs this in the package folder; resolve paths from where the user ran it.
const base = process.env.INIT_CWD ?? process.cwd();
const video = resolve(base, videoArg);
const runDir = resolve(base, runArg);
const framesPath = video.replace(/\.(mov|mp4)$/, ".frames.ndjson");
for (const p of [video, framesPath, join(runDir, "truth.ndjson"), join(runDir, "hand-history.json")])
  if (!existsSync(p)) {
    console.error(`Missing: ${p}`);
    process.exit(2);
  }

const frames = parseNdjson<FrameLine>(readFileSync(framesPath, "utf8"));
const truthAll = parseNdjson<TruthLine & { type: string }>(readFileSync(join(runDir, "truth.ndjson"), "utf8"));
const runComplete = truthAll.find((t) => t.type === "runComplete");
const truth = truthAll.filter((t) => t.type !== "runComplete");
const histories = JSON.parse(readFileSync(join(runDir, "hand-history.json"), "utf8")) as HandHistory[];
const manifest = JSON.parse(readFileSync(join(runDir, "manifest.json"), "utf8")) as {
  runId: string;
  scenario: { id: string; title: string; expected: ScenarioFile["expected"] } | null;
};

const out = resolve(base, outArg ?? join(runDir, `comparison-${basename(video).replace(/\.(mov|mp4)$/, "")}`));
mkdirSync(join(out, "frames"), { recursive: true });

// 1. Decoded frames must match the sidecar one to one (no invented frames).
const probe = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-count_frames", "-show_entries", "stream=nb_read_frames,width,height", "-of", "json", video], {
  encoding: "utf8",
});
const stream = probe.status === 0 ? (JSON.parse(probe.stdout).streams?.[0] ?? {}) : {};
const decodedFrames = Number(stream.nb_read_frames ?? 0);

// 2. Align frames with truth states.
const alignment = alignStates(frames, truth, runComplete?.wallClockMs ?? null);

// 3. Extract one frame per state.
for (const s of alignment.states) {
  if (!s.representative) continue;
  const png = join(out, "frames", `state-${String(s.stateId).padStart(3, "0")}.png`);
  const r = spawnSync("ffmpeg", ["-v", "error", "-y", "-ss", s.representative.ptsSec.toFixed(4), "-i", video, "-frames:v", "1", png]);
  if (r.status !== 0) console.error(`Could not extract frame for state ${s.stateId}`);
}

// 4. Hand history against the scenario's hand-written expectation (scenario runs).
let scenarioCheck: { id: string; matches: boolean; differences: string[] } | null = null;
if (manifest.scenario) {
  const h = histories[0] as HandHistory;
  const exp = manifest.scenario.expected;
  const differences: string[] = [];
  const oneBased = (rec: Record<string, number>) => Object.fromEntries(Object.entries(rec).map(([k, v]) => [String(Number(k) + 1), v]));
  const cmp = (what: string, a: unknown, b: unknown) => {
    if (JSON.stringify(a) !== JSON.stringify(b)) differences.push(`${what}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
  };
  cmp("final stacks", oneBased(h.result.finalStacks), exp.finalStacks);
  cmp("payouts", oneBased(h.result.payouts), exp.payouts);
  cmp("board", h.board.split(" ").slice(0, exp.board ? exp.board.split(" ").length : 0).join(" "), exp.board);
  cmp("showdown", h.result.showdown, exp.showdown);
  if (exp.labels) cmp("action labels", h.actions.map((a) => a.label), exp.labels);
  scenarioCheck = { id: manifest.scenario.id, matches: differences.length === 0, differences };
}

const checks = {
  decodedFramesMatchSidecar: decodedFrames === frames.length,
  recordingCoversRun: alignment.recordingCoversRun,
  everyStateHasAFrame: alignment.statesWithoutFrames.length === 0,
  scenarioMatchesExpected: scenarioCheck ? scenarioCheck.matches : null,
};
const report = {
  video,
  runDir,
  runId: manifest.runId,
  framesInSidecar: frames.length,
  decodedFrames,
  resolution: `${stream.width}x${stream.height}`,
  truthStates: truth.length,
  statesWithFrames: alignment.statesWithFrames,
  statesWithoutFrames: alignment.statesWithoutFrames,
  framesBeforeFirstState: alignment.framesBeforeFirstState,
  framesAfterLastState: alignment.framesAfterLastState,
  scenarioCheck,
  checks,
  ok: Object.values(checks).every((v) => v !== false),
  states: alignment.states.map((s) => ({ ...s, frames: s.frames.length, firstFrame: s.frames[0] ?? null })),
};
writeFileSync(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
copyFileSync(join(runDir, "hand-history.txt"), join(out, "hand-history.txt"));

// 5. HTML contact sheet.
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const fmt = (n: number) => n.toLocaleString("en-US");
const cardText = (c: { rank: string; suit: string } | "back") => (c === "back" ? "??" : `${c.rank}${c.suit[0]}`);
function truthSummary(v: VisibleState): string {
  const seats = v.seats
    .filter((s): s is NonNullable<typeof s> => s !== null)
    .map(
      (s) =>
        `<tr class="${s.acting ? "acting" : ""}"><td>${s.seat + 1}${s.seat === v.button ? " (D)" : ""}</td><td>${esc(s.name)}</td><td>${s.allIn && s.stack === 0 ? "All-in" : fmt(s.stack)}</td><td>${s.bet ? fmt(s.bet) : ""}</td><td>${s.cards ? s.cards.map(cardText).join(" ") : s.folded ? "folded" : ""}</td><td>${esc(s.label ?? "")}${s.handName ? ` · ${esc(s.handName)}` : ""}</td></tr>`,
    )
    .join("");
  return `<div>Street: <b>${v.street}</b> · Board: <b>${v.board.map(cardText).join(" ") || "none"}</b> · Pots: <b>${v.pots.map(fmt).join(" + ") || "0"}</b> · Total pot: <b>${fmt(v.totalPot)}</b></div>
  <table><tr><th>Seat</th><th>Name</th><th>Stack</th><th>Bet</th><th>Cards</th><th>Label</th></tr>${seats}</table>`;
}
const rows = alignment.states
  .map((s, i) => {
    const t = truth[i] as TruthLine;
    const img = s.representative ? `<img src="frames/state-${String(s.stateId).padStart(3, "0")}.png">` : `<div class="missing">No recorded frame</div>`;
    return `<section><h2>State ${s.stateId}: ${esc(s.description)}</h2>
      <p class="meta">${s.frames.length} recorded frame(s) in this state; shown: frame ${s.representative?.frame ?? "-"} at ${s.representative ? s.representative.ptsSec.toFixed(3) : "-"} s.
      Painted at ${new Date(t.wallClockMs).toISOString()}.</p>
      <div class="pair">${img}<div class="truth">${truthSummary(t.visible as VisibleState)}</div></div></section>`;
  })
  .join("\n");
writeFileSync(
  join(out, "report.html"),
  `<!doctype html><meta charset="utf-8"><title>Recording vs ground truth: ${esc(manifest.runId)}</title>
<style>body{font:14px -apple-system,Helvetica,sans-serif;margin:24px;color:#222}section{border-top:1px solid #ccc;padding:12px 0}
.pair{display:flex;gap:16px;align-items:flex-start}img{width:640px;border:1px solid #999}.truth{flex:1}table{border-collapse:collapse;margin-top:8px}
td,th{border:1px solid #ccc;padding:3px 8px;text-align:left}tr.acting{background:#fff3c4}.meta{color:#666}.missing{width:640px;height:400px;background:#eee;display:flex;align-items:center;justify-content:center}
.pass{color:#187a3a}.fail{color:#b00020}pre{background:#f6f6f6;padding:12px}</style>
<h1>Recording vs ground truth</h1>
<p>Run <b>${esc(manifest.runId)}</b>${manifest.scenario ? ` (scenario ${esc(manifest.scenario.id)}: ${esc(manifest.scenario.title)})` : ""}<br>Recording <b>${esc(video)}</b></p>
<ul>${Object.entries(checks)
    .map(([k, v]) => `<li class="${v === false ? "fail" : "pass"}">${v === null ? "n/a" : v ? "PASS" : "FAIL"} ${k}</li>`)
    .join("")}</ul>
<p>${frames.length} frames in the sidecar, ${decodedFrames} decoded; ${truth.length} truth states, ${alignment.statesWithFrames} with at least one recorded frame.</p>
${scenarioCheck && !scenarioCheck.matches ? `<pre>${esc(scenarioCheck.differences.join("\n"))}</pre>` : ""}
<h2>Hand history (ground truth)</h2><pre>${esc(readFileSync(join(runDir, "hand-history.txt"), "utf8"))}</pre>
${rows}`,
);

console.log(`Recording: ${frames.length} frames (${decodedFrames} decoded), ${report.resolution}`);
console.log(`Truth: ${truth.length} states, ${alignment.statesWithFrames} shown in the recording${alignment.statesWithoutFrames.length ? `; missing: ${alignment.statesWithoutFrames.join(", ")}` : ""}`);
if (scenarioCheck) console.log(`Scenario ${scenarioCheck.id}: hand history ${scenarioCheck.matches ? "matches" : "DIFFERS FROM"} the hand-written expectation`);
for (const [k, v] of Object.entries(checks)) console.log(`${v === null ? "n/a " : v ? "PASS" : "FAIL"}  ${k}`);
console.log(`Report: ${join(out, "report.html")}`);
process.exit(report.ok ? 0 : 1);

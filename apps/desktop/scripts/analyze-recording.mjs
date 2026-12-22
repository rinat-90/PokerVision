// Checks one PokerVision recording against its sidecars, using only the files
// on disk and ffprobe:
//
//   node scripts/analyze-recording.mjs <recording.mov|.mp4> [--json]
//
// - frames.ndjson: indexes contiguous; ptsSec and wallClockMs strictly increasing.
// - Timeline consistency: elapsed wall-clock time matches ptsSec for every frame
//   (they drift apart only if the timeline lost time, e.g. a sleep not counted).
// - No fabricated frames: ffprobe decodes exactly as many frames as the sidecar
//   lists, and each decoded frame's timestamp matches its sidecar ptsSec.
// - Gaps: every interval > 1 s without a frame, with the system events
//   (lock, sleep, wake...) from events.ndjson that fall inside or near it.
// Exit code 0 when every check passes, 1 otherwise.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const video = process.argv[2];
const asJson = process.argv.includes("--json");
if (!video || !existsSync(video)) {
  console.error("usage: node scripts/analyze-recording.mjs <recording.mov|.mp4> [--json]");
  process.exit(2);
}
const base = video.replace(/\.(mov|mp4)$/, "");
const readNdjson = (p) =>
  existsSync(p) ? readFileSync(p, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : null;

const frames = readNdjson(`${base}.frames.ndjson`) ?? [];
const events = readNdjson(`${base}.events.ndjson`);

// Sidecar checks
let contiguous = true;
let monotonicPts = true;
let monotonicWall = true;
let maxDriftMs = 0;
const gaps = [];
for (let i = 0; i < frames.length; i++) {
  const f = frames[i];
  if (f.frame !== i) contiguous = false;
  if (i === 0) continue;
  const p = frames[i - 1];
  if (!(f.ptsSec > p.ptsSec)) monotonicPts = false;
  if (!(f.wallClockMs > p.wallClockMs)) monotonicWall = false;
  const drift = Math.abs(f.wallClockMs - frames[0].wallClockMs - f.ptsSec * 1000);
  maxDriftMs = Math.max(maxDriftMs, drift);
  const dt = f.ptsSec - p.ptsSec;
  if (dt > 1) {
    const from = p.wallClockMs;
    const to = f.wallClockMs;
    gaps.push({
      afterFrame: p.frame,
      startPtsSec: +p.ptsSec.toFixed(3),
      durationSec: +dt.toFixed(3),
      wallDurationSec: +((to - from) / 1000).toFixed(3),
      startLocal: new Date(from).toLocaleTimeString(),
      endLocal: new Date(to).toLocaleTimeString(),
      events: (events ?? [])
        .filter((e) => e.wallClockMs >= from - 2000 && e.wallClockMs <= to + 2000)
        .map((e) => `${e.event}@${new Date(e.wallClockMs).toLocaleTimeString()}`),
    });
  }
}

// Decoded frames vs sidecar
const probe = spawnSync(
  "ffprobe",
  ["-v", "error", "-select_streams", "v:0", "-show_entries", "frame=pts_time", "-of", "csv=p=0", video],
  { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
);
const decoded = probe.status === 0 ? probe.stdout.split("\n").filter(Boolean).map((l) => Number(l.split(",")[0])) : [];
let maxPtsMismatchMs = 0;
if (decoded.length === frames.length) {
  for (let i = 0; i < decoded.length; i++)
    maxPtsMismatchMs = Math.max(maxPtsMismatchMs, Math.abs(decoded[i] - decoded[0] - frames[i].ptsSec) * 1000);
}
const durationProbe = spawnSync(
  "ffprobe",
  ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", video],
  { encoding: "utf8" },
);

const checks = {
  playable: probe.status === 0 && decoded.length > 0,
  sidecarContiguous: contiguous,
  ptsMonotonic: monotonicPts,
  wallClockMonotonic: monotonicWall,
  timelineMatchesWallClock: maxDriftMs <= 100,
  noFabricatedFrames: decoded.length === frames.length && maxPtsMismatchMs <= 2, // .mov stores time in 1/600 s units (1.67 ms)
  eventsFilePresent: events !== null,
};
const report = {
  video,
  framesInSidecar: frames.length,
  framesDecoded: decoded.length,
  videoDurationSec: Number(durationProbe.stdout.trim()) || null,
  lastFramePtsSec: frames.at(-1)?.ptsSec ?? null,
  maxTimelineDriftMs: Math.round(maxDriftMs),
  maxDecodedPtsMismatchMs: +maxPtsMismatchMs.toFixed(3),
  gaps,
  events: (events ?? []).map((e) => ({ event: e.event, local: new Date(e.wallClockMs).toLocaleTimeString(), ptsSec: e.ptsSec })),
  checks,
  ok: Object.values(checks).every(Boolean),
};

if (asJson) console.log(JSON.stringify(report, null, 2));
else {
  console.log(`${video}`);
  console.log(`frames: ${report.framesInSidecar} in sidecar, ${report.framesDecoded} decoded; video ${report.videoDurationSec} s`);
  console.log(`timeline drift vs wall clock: max ${report.maxTimelineDriftMs} ms; decoded vs sidecar pts: max ${report.maxDecodedPtsMismatchMs} ms`);
  for (const g of gaps)
    console.log(`gap after frame ${g.afterFrame} at ${g.startPtsSec} s: ${g.durationSec} s (${g.startLocal} → ${g.endLocal}) events: ${g.events.join(", ") || "none"}`);
  console.log(`events: ${report.events.map((e) => `${e.event}@${e.local}`).join(", ") || "none"}`);
  for (const [k, v] of Object.entries(checks)) console.log(`${v ? "PASS" : "FAIL"}  ${k}`);
}
process.exit(report.ok ? 0 : 1);

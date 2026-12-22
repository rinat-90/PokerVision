// Real-capture verification, run as its own Electron app (`pnpm verify:capture [mode]`).
//
// It starts the harmless test-pattern window and captures ONLY that window with
// the same CaptureService the app uses. Every check uses real frames, and every
// output file is decoded with ffprobe.
//
// Modes:
//   quick (default)  normal stop; window closed while recording; capture stopped
//                    while recording; 5 consecutive recordings in one preview;
//                    3 preview restarts; hard kill (SIGKILL) of the helper while
//                    recording, for MP4 and for fragmented MOV.
//   soak <seconds> <mp4|mov>   one long recording with resource sampling.
//   window <title> <seconds>   records an existing window with exactly this
//                    title (for example "PokerVision Simulator") into the app's
//                    normal recordings folder, ~/Movies/PokerVision. Scripted
//                    stand-in for clicking Record and Stop in the app.
//
// Results go to dist/verify/report.json. Recordings go to a temp folder.
// Needs Screen Recording permission for Electron and an unlocked screen.

import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { app } from "electron";
import { CaptureService, type CaptureServiceOptions } from "../main/capture-service";
import type { CaptureEvent, CaptureStats, RecordingResult } from "../shared/ipc-contract";

const appDir = join(__dirname, "..", "..");
const recordingsDir = mkdtempSync(join(tmpdir(), "pokervision-verify-"));
const started = Date.now();
const events: Array<CaptureEvent & { t: number }> = [];
const patterns: ChildProcess[] = [];
let waiters: Array<{ match: (e: CaptureEvent) => boolean; resolve: (e: CaptureEvent) => void }> = [];
let lastStats: CaptureStats | null = null;

function makeService(extra: Partial<CaptureServiceOptions> = {}): CaptureService {
  return new CaptureService({
    helperPath: join(appDir, "build", "pv-capture"),
    recordingsDir,
    ownPid: process.pid,
    emit: (event) => {
      if (event.type === "stats") lastStats = event.stats;
      else if (event.type !== "preview") events.push({ ...event, t: Date.now() - started });
      waiters = waiters.filter((w) => {
        if (!w.match(event)) return true;
        w.resolve(event);
        return false;
      });
    },
    ...extra,
  });
}

function waitFor(match: (e: CaptureEvent) => boolean, timeoutMs: number, what: string): Promise<CaptureEvent> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${what}`)), timeoutMs);
    waiters.push({
      match,
      resolve: (e) => {
        clearTimeout(timer);
        resolve(e);
      },
    });
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function startPattern(): ChildProcess {
  const child = spawn(process.execPath, [join(appDir, "test-pattern")], { stdio: "ignore" });
  patterns.push(child);
  return child;
}

async function findPatternWindow(service: CaptureService): Promise<number> {
  for (let i = 0; i < 20; i++) {
    const list = await service.listWindows();
    if (!list.ok) throw new Error(`${list.error.code}: ${list.error.message}`);
    const w = list.windows.find((x) => x.title === "PokerVision Test Pattern");
    if (w) return w.id;
    await sleep(500);
  }
  throw new Error("Test pattern window did not appear");
}

async function startCapture(service: CaptureService, windowId: number) {
  const r = service.startPreview(windowId);
  if (!r.ok) throw new Error(r.error.message);
  await waitFor((e) => e.type === "status" && e.status === "previewing", 15_000, "preview");
  // macOS sends no frames for a window that is not being redrawn, for example
  // while the screen is locked. That is reported, not treated as success.
  await waitFor((e) => e.type === "preview", 10_000, "first preview frame (is the screen locked?)");
}

async function record(service: CaptureService, seconds: number, stop: () => unknown): Promise<RecordingResult> {
  const r = await service.startRecording();
  if (!r.ok) throw new Error(r.error.message);
  await waitFor((e) => e.type === "recordingStarted", 5_000, "recordingStarted");
  // Listen for the end from the start: the recording may also end early (window closed).
  let ended = false;
  const done = waitFor((e) => e.type === "recordingStopped", (seconds + 30) * 1000, "recordingStopped").then((e) => {
    ended = true;
    return e;
  });
  const deadline = Date.now() + seconds * 1000;
  while (!ended && Date.now() < deadline) await sleep(100);
  if (!ended) await stop();
  const e = await done;
  if (e.type !== "recordingStopped") throw new Error("unexpected event");
  return e.result;
}

type Probe = { decodedFrames: number | null; durationSec: number | null; codec: string | null; error?: string };

/** Independent check with ffprobe: decodes every frame. */
function probe(path: string): Probe {
  if (!existsSync(path)) return { decodedFrames: null, durationSec: null, codec: null, error: "missing" };
  const r = spawnSync(
    "ffprobe",
    ["-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries", "stream=codec_name,nb_read_frames:format=duration", "-of", "json", path],
    { encoding: "utf8" },
  );
  if (r.status !== 0) return { decodedFrames: null, durationSec: null, codec: null, error: (r.stderr || "ffprobe failed").trim().slice(0, 300) };
  const j = JSON.parse(r.stdout);
  return {
    decodedFrames: Number(j.streams?.[0]?.nb_read_frames ?? Number.NaN),
    durationSec: Number(j.format?.duration ?? Number.NaN),
    codec: j.streams?.[0]?.codec_name ?? null,
  };
}

/** Checks the timestamp sidecar: contiguous indexes, strictly increasing times. */
function checkTimestamps(path: string) {
  if (!existsSync(path)) return { lines: 0, ok: false, error: "missing" };
  const lines = readFileSync(path, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  let contiguous = true;
  let monotonic = true;
  let maxGapMs = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].frame !== i) contiguous = false;
    if (i > 0) {
      const dt = lines[i].ptsSec - lines[i - 1].ptsSec;
      if (!(dt > 0) || lines[i].wallClockMs < lines[i - 1].wallClockMs) monotonic = false;
      maxGapMs = Math.max(maxGapMs, dt * 1000);
    }
  }
  return { lines: lines.length, contiguous, monotonic, maxGapMs: Math.round(maxGapMs), ok: contiguous && monotonic };
}

function verifyResult(result: RecordingResult) {
  return {
    ...result,
    probe: probe(result.videoPath),
    timestamps: checkTimestamps(result.timestampsPath),
    bytesOnDisk: existsSync(result.videoPath) ? statSync(result.videoPath).size : 0,
  };
}

function helperProcesses(): string[] {
  const r = spawnSync("pgrep", ["-fl", "build/pv-capture"], { encoding: "utf8" });
  return r.stdout.trim().split("\n").filter(Boolean);
}

function rssMb(pid: number | undefined): number | null {
  if (!pid) return null;
  try {
    return Number(execFileSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" }).trim()) / 1024;
  } catch {
    return null;
  }
}

async function quick(report: Record<string, unknown>) {
  const service = makeService();

  // 1. Normal stop.
  let pattern = startPattern();
  let id = await findPatternWindow(service);
  await startCapture(service, id);
  report.normalStop = verifyResult(await record(service, 10, () => service.stopRecording()));

  // 2. Five consecutive recordings in one preview session.
  const consecutive = [];
  for (let i = 0; i < 5; i++) consecutive.push(verifyResult(await record(service, 3, () => service.stopRecording())));
  report.consecutiveRecordings = consecutive;
  await service.stopPreview();
  report.helpersAfterStop = helperProcesses();

  // 3. Three preview restarts, each with a short recording.
  const restarts = [];
  for (let i = 0; i < 3; i++) {
    await startCapture(service, id);
    restarts.push(verifyResult(await record(service, 2, () => service.stopRecording())));
    await service.stopPreview();
  }
  report.previewRestarts = restarts;
  report.helpersAfterRestarts = helperProcesses();

  // 4. Captured window closes while recording.
  await startCapture(service, id);
  const closedError = waitFor((e) => e.type === "error" && e.error.code === "window_closed", 20_000, "window_closed");
  report.windowClosedWhileRecording = verifyResult(await record(service, 6, () => pattern.kill("SIGTERM")));
  await closedError;
  await waitFor((e) => e.type === "status" && e.status === "idle", 10_000, "idle after window close");
  report.statusAfterWindowClose = service.getStatus();
  report.helpersAfterWindowClose = helperProcesses();

  // 5. Capture stopped while recording (the path used when the app quits).
  pattern = startPattern();
  id = await findPatternWindow(service);
  await startCapture(service, id);
  report.stopCaptureWhileRecording = verifyResult(await record(service, 5, () => service.dispose()));
  report.statusAfterDispose = service.getStatus();

  // 6. Hard kill of the helper while recording: MP4 (default) and fragmented MOV.
  for (const [label, opts] of [
    ["hardKillMp4", { container: "mp4" as const }],
    ["hardKillFragmentedMov", { container: "mov" as const, fragmentSeconds: 2 }],
  ] as const) {
    const s = makeService(opts);
    id = await findPatternWindow(s);
    await startCapture(s, id);
    const r = await s.startRecording();
    if (!r.ok) throw new Error(r.error.message);
    const startedEvent = (await waitFor((e) => e.type === "recordingStarted", 5_000, "recordingStarted")) as Extract<
      CaptureEvent,
      { type: "recordingStarted" }
    >;
    await sleep(8_000);
    const pid = s.helperPid();
    if (pid) process.kill(pid, "SIGKILL");
    await waitFor((e) => e.type === "status" && e.status === "idle", 10_000, "idle after hard kill");
    report[label] = {
      videoPath: startedEvent.videoPath,
      probe: probe(startedEvent.videoPath),
      timestamps: checkTimestamps(startedEvent.videoPath.replace(/\.(mp4|mov)$/, ".frames.ndjson")),
      crashReported: events.some((e) => e.type === "error" && e.error.code === "helper_crashed" && e.t > Date.now() - started - 12_000),
    };
  }
  pattern.kill("SIGTERM");
  report.helpersAtEnd = helperProcesses();
}

async function soak(report: Record<string, unknown>, seconds: number, container: "mp4" | "mov") {
  const service = makeService(container === "mov" ? { container, fragmentSeconds: 2 } : { container });
  startPattern();
  const id = await findPatternWindow(service);
  await startCapture(service, id);
  const samples: Array<Record<string, number | null>> = [];
  const sampler = setInterval(() => {
    samples.push({
      t: Math.round((Date.now() - started) / 1000),
      fps: lastStats?.fps ?? null,
      helperCpu: lastStats?.helperCpuPercent ?? null,
      framesWritten: lastStats?.framesWritten ?? null,
      framesDropped: lastStats?.framesDropped ?? null,
      helperRssMb: rssMb(service.helperPid()),
    });
  }, 15_000);
  const result = await record(service, seconds, () => service.stopRecording());
  clearInterval(sampler);
  await service.stopPreview();
  report.soak = { seconds, container, result: verifyResult(result), samples };
  report.helpersAtEnd = helperProcesses();
}

async function recordWindow(report: Record<string, unknown>, title: string, seconds: number) {
  const service = makeService({ container: "mov", fragmentSeconds: 2, recordingsDir: join(app.getPath("videos"), "PokerVision") });
  let id: number | null = null;
  for (let i = 0; i < 40 && id === null; i++) {
    const list = await service.listWindows();
    if (!list.ok) throw new Error(`${list.error.code}: ${list.error.message}`);
    const w = list.windows.find((x) => x.title === title);
    if (w?.blockedReason) throw new Error(`Window "${title}" is blocked: ${w.blockedReason}`);
    id = w?.id ?? null;
    if (id === null) await sleep(500);
  }
  if (id === null) throw new Error(`No window titled "${title}"`);
  await startCapture(service, id);
  report.window = { title, seconds, result: verifyResult(await record(service, seconds, () => service.stopRecording())) };
  await service.stopPreview();
  report.helpersAtEnd = helperProcesses();
}

app.whenReady().then(async () => {
  const outDir = join(appDir, "dist", "verify");
  mkdirSync(outDir, { recursive: true });
  const args = process.argv.slice(process.argv.indexOf(join(appDir, "dist", "verify")) + 1).filter((a) => !a.startsWith("-"));
  const mode = args[0] ?? "quick";
  const report: Record<string, unknown> = { mode, startedAt: new Date().toISOString(), recordingsDir };
  try {
    const permission = await makeService().getPermission();
    report.permission = permission;
    if (!permission.granted) throw new Error("Screen Recording permission is not granted to Electron");
    if (mode === "window") await recordWindow(report, args[1] ?? "", Number(args[2] ?? 30));
    else if (mode === "soak") await soak(report, Number(args[1] ?? 900), args[2] === "mov" ? "mov" : "mp4");
    else await quick(report);
    report.ok = true;
  } catch (error) {
    report.ok = false;
    report.error = String((error as Error).message);
  }
  for (const p of patterns) p.kill("SIGTERM");
  report.events = events;
  writeFileSync(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  app.exit(report.ok ? 0 : 1);
});

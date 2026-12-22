// Owns the Swift capture helper process and the capture state machine.
// Kept free of Electron imports so it can be tested directly against the real helper.

import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type CaptureError,
  type CaptureErrorCode,
  type CaptureEvent,
  type CaptureStats,
  type CaptureStatus,
  type CaptureWindow,
  type CommandResult,
  type ListWindowsResult,
  type PermissionState,
  type RecordingResult,
  blockedReasonFor,
} from "../shared/ipc-contract";
import { type HelperMessage, LineSplitter, parseHelperLine } from "./helper-protocol";

export type CaptureServiceOptions = {
  helperPath: string;
  recordingsDir: string;
  /** Windows owned by this process (our own UI) are never offered for capture. */
  ownPid: number;
  emit: (event: CaptureEvent) => void;
  maxFps?: number;
  previewFps?: number;
  startTimeoutMs?: number;
  /** Recording container. "mov" with fragmentSeconds keeps crash-interrupted files playable. */
  container?: "mp4" | "mov";
  fragmentSeconds?: number;
};

const KNOWN_ERROR_CODES: readonly CaptureErrorCode[] = [
  "permission_denied",
  "window_not_found",
  "capture_failed",
  "capture_interrupted",
  "recording_failed",
];

function toCaptureError(code: string, message: string): CaptureError {
  const known = KNOWN_ERROR_CODES.find((c) => c === code);
  return { code: known ?? "capture_failed", message };
}

const fail = (code: CaptureErrorCode, message: string): CommandResult => ({ ok: false, error: { code, message } });

export function recordingBaseName(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `recording-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(
    date.getMinutes(),
  )}-${pad(date.getSeconds())}`;
}

type StatsSummary = { samples: number; fpsSum: number; cpuSum: number; cpuMax: number };

export class CaptureService {
  private status: CaptureStatus = "idle";
  private child: ChildProcessWithoutNullStreams | null = null;
  private window: CaptureWindow | null = null;
  private knownWindows = new Map<number, CaptureWindow>();
  private recordings = new Set<string>();
  private stopRequested = false;
  private startTimer: NodeJS.Timeout | null = null;
  private recordingMeta: { startedAt: Date; summary: StatsSummary } | null = null;
  private exitWaiters: Array<() => void> = [];
  private helperReportedError = false;

  constructor(private readonly options: CaptureServiceOptions) {}

  getStatus(): CaptureStatus {
    return this.status;
  }

  helperAvailable(): boolean {
    return existsSync(this.options.helperPath);
  }

  // ---- One-shot helper commands ----

  private runOnce(args: string[], timeoutMs = 20_000): Promise<HelperMessage[]> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.options.helperPath, args, { stdio: ["ignore", "pipe", "pipe"] });
      const splitter = new LineSplitter();
      const messages: HelperMessage[] = [];
      let stderr = "";
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new Error(`Capture helper timed out (${args[0]})`));
      }, timeoutMs);
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        for (const line of splitter.push(chunk)) {
          const message = parseHelperLine(line);
          if (message) messages.push(message);
        }
      });
      child.stderr.on("data", (chunk) => {
        stderr += String(chunk);
      });
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on("close", () => {
        clearTimeout(timer);
        if (messages.length === 0 && stderr) reject(new Error(stderr.trim()));
        else resolve(messages);
      });
    });
  }

  private async permission(args: string[]): Promise<PermissionState> {
    if (!this.helperAvailable()) {
      return {
        granted: false,
        helperAvailable: false,
        helperError: `Capture helper not found at ${this.options.helperPath}. Run the build first.`,
      };
    }
    try {
      const messages = await this.runOnce(args);
      const result = messages.find((m) => m.type === "permission");
      if (result?.type !== "permission") throw new Error("Capture helper gave no permission answer");
      return { granted: result.granted, helperAvailable: true };
    } catch (error) {
      return { granted: false, helperAvailable: false, helperError: String((error as Error).message) };
    }
  }

  getPermission(): Promise<PermissionState> {
    return this.permission(["permission"]);
  }

  requestPermission(): Promise<PermissionState> {
    return this.permission(["request-permission"]);
  }

  async listWindows(): Promise<ListWindowsResult> {
    if (!this.helperAvailable()) {
      return { ok: false, error: { code: "helper_missing", message: "Capture helper is missing. Run the build first." } };
    }
    let messages: HelperMessage[];
    try {
      messages = await this.runOnce(["list-windows"]);
    } catch (error) {
      return { ok: false, error: { code: "helper_crashed", message: String((error as Error).message) } };
    }
    const error = messages.find((m) => m.type === "error");
    if (error?.type === "error") return { ok: false, error: toCaptureError(error.code, error.message) };
    const list = messages.find((m) => m.type === "windows");
    if (list?.type !== "windows") {
      return { ok: false, error: { code: "capture_failed", message: "Capture helper returned no window list" } };
    }

    const windows: CaptureWindow[] = list.windows
      .filter((w) => w.pid !== this.options.ownPid)
      .map((w) => {
        const blockedReason = blockedReasonFor(w);
        return blockedReason ? { ...w, blockedReason } : { ...w };
      })
      .sort((a, b) => a.appName.localeCompare(b.appName) || a.title.localeCompare(b.title));
    this.knownWindows = new Map(windows.map((w) => [w.id, w]));
    return { ok: true, windows };
  }

  // ---- Long-running capture ----

  private setStatus(status: CaptureStatus): void {
    this.status = status;
    this.options.emit(this.window ? { type: "status", status, window: this.window } : { type: "status", status });
  }

  startPreview(windowId: number): CommandResult {
    if (this.status !== "idle") return fail("invalid_state", `Cannot start a preview while ${this.status}`);
    if (!this.helperAvailable()) return fail("helper_missing", "Capture helper is missing. Run the build first.");
    const window = this.knownWindows.get(windowId);
    if (!window) return fail("window_not_found", "Select a window from the current list (refresh the list first).");
    if (window.blockedReason) return fail("window_blocked", window.blockedReason);

    this.window = window;
    this.stopRequested = false;
    this.helperReportedError = false;
    const args = [
      "capture",
      "--window-id",
      String(windowId),
      "--max-fps",
      String(this.options.maxFps ?? 30),
      "--preview-fps",
      String(this.options.previewFps ?? 4),
    ];
    const child = spawn(this.options.helperPath, args, { stdio: ["pipe", "pipe", "pipe"] });
    this.child = child;
    this.setStatus("starting");

    const splitter = new LineSplitter();
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      for (const line of splitter.push(chunk)) {
        const message = parseHelperLine(line);
        if (message) this.onHelperMessage(message);
      }
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + String(chunk)).slice(-4000);
    });
    child.stdin.on("error", () => {
      // The helper exited; the close handler reports it.
    });
    child.on("error", (error) => {
      this.options.emit({ type: "error", error: { code: "helper_crashed", message: error.message } });
    });
    child.on("close", (code, signal) => {
      if (this.child === child) this.onHelperExit(code, signal, stderr);
    });

    this.startTimer = setTimeout(() => {
      if (this.status === "starting") {
        this.options.emit({
          type: "error",
          error: { code: "capture_failed", message: "Capture did not start within 10 seconds." },
        });
        void this.stopPreview();
      }
    }, this.options.startTimeoutMs ?? 10_000);
    return { ok: true };
  }

  private onHelperMessage(message: HelperMessage): void {
    const emit = this.options.emit;
    switch (message.type) {
      case "started":
        if (this.startTimer) clearTimeout(this.startTimer);
        this.setStatus("previewing");
        break;
      case "preview":
        emit({ type: "preview", dataUrl: `data:image/jpeg;base64,${message.jpegBase64}`, frameIndex: message.frameIndex });
        break;
      case "stats": {
        const { type: _type, ...stats } = message;
        if (this.recordingMeta && stats.recording) {
          const s = this.recordingMeta.summary;
          s.samples += 1;
          s.fpsSum += stats.fps;
          s.cpuSum += stats.helperCpuPercent;
          s.cpuMax = Math.max(s.cpuMax, stats.helperCpuPercent);
        }
        emit({ type: "stats", stats: stats as CaptureStats });
        break;
      }
      case "recordingStarted":
        this.recordings.add(message.videoPath);
        this.recordingMeta = { startedAt: new Date(), summary: { samples: 0, fpsSum: 0, cpuSum: 0, cpuMax: 0 } };
        this.setStatus("recording");
        emit({ type: "recordingStarted", videoPath: message.videoPath, width: message.width, height: message.height });
        break;
      case "recordingStopped": {
        const { type: _type, ...result } = message;
        void this.writeRecordingSummary(result);
        if (this.status === "recording") this.setStatus("previewing");
        emit({ type: "recordingStopped", result });
        break;
      }
      case "windowClosed":
        emit({
          type: "error",
          error: { code: "window_closed", message: "The captured window was closed. Capture stopped; any recording was saved." },
        });
        break;
      case "error":
        this.helperReportedError = true;
        emit({ type: "error", error: toCaptureError(message.code, message.message) });
        break;
      case "stopped":
      case "permission":
      case "windows":
      case "systemEvent": // also written to the recording's events file by the helper
        break;
    }
  }

  private async writeRecordingSummary(result: RecordingResult): Promise<void> {
    const meta = this.recordingMeta;
    this.recordingMeta = null;
    const s = meta?.summary;
    const summary = {
      app: "PokerVision",
      startedAt: meta?.startedAt.toISOString(),
      window: this.window && { title: this.window.title, appName: this.window.appName, bundleId: this.window.bundleId },
      result,
      benchmark: s && s.samples > 0
        ? {
            statsSamples: s.samples,
            meanCaptureFps: s.fpsSum / s.samples,
            meanHelperCpuPercent: s.cpuSum / s.samples,
            maxHelperCpuPercent: s.cpuMax,
            maxFpsSetting: this.options.maxFps ?? 30,
            encoder: "H.264 (AVAssetWriter), variable frame rate, keyframe every 2 s of frames",
          }
        : undefined,
    };
    try {
      await writeFile(result.videoPath.replace(/\.(mp4|mov)$/, ".json"), `${JSON.stringify(summary, null, 2)}\n`);
    } catch {
      // The video and timestamps are the primary outputs; the summary is best effort.
    }
  }

  private onHelperExit(code: number | null, signal: NodeJS.Signals | null, stderr: string): void {
    if (this.startTimer) clearTimeout(this.startTimer);
    const wasRequested = this.stopRequested;
    this.child = null;
    this.recordingMeta = null;
    if (!wasRequested && code !== 0 && !this.helperReportedError) {
      const detail = stderr.trim().split("\n").pop() ?? "";
      this.options.emit({
        type: "error",
        error: {
          code: "helper_crashed",
          message: `Capture helper exited unexpectedly (${signal ?? `code ${code}`})${detail ? `: ${detail}` : ""}`,
        },
      });
    }
    this.window = null;
    this.setStatus("idle");
    for (const resolve of this.exitWaiters.splice(0)) resolve();
  }

  private send(command: Record<string, unknown>): boolean {
    if (!this.child || this.child.stdin.destroyed) return false;
    this.child.stdin.write(`${JSON.stringify(command)}\n`);
    return true;
  }

  async startRecording(): Promise<CommandResult> {
    if (this.status !== "previewing") return fail("invalid_state", "Start a preview before recording.");
    await mkdir(this.options.recordingsDir, { recursive: true });
    const base = join(this.options.recordingsDir, recordingBaseName(new Date()));
    const ext = this.options.container ?? "mp4";
    const command: Record<string, unknown> = {
      cmd: "start_recording",
      videoPath: `${base}.${ext}`,
      timestampsPath: `${base}.frames.ndjson`,
    };
    if (ext === "mov" && this.options.fragmentSeconds) command.fragmentSeconds = this.options.fragmentSeconds;
    const sent = this.send(command);
    return sent ? { ok: true } : fail("invalid_state", "Capture is not running.");
  }

  stopRecording(): CommandResult {
    if (this.status !== "recording") return fail("invalid_state", "Not recording.");
    return this.send({ cmd: "stop_recording" }) ? { ok: true } : fail("invalid_state", "Capture is not running.");
  }

  /** Stops capture, finalises any recording and waits for the helper to exit. */
  stopPreview(): Promise<CommandResult> {
    const child = this.child;
    if (!child) return Promise.resolve({ ok: true });
    this.stopRequested = true;
    this.setStatus("stopping");
    const exited = new Promise<void>((resolve) => this.exitWaiters.push(resolve));
    this.send({ cmd: "stop" });
    child.stdin.end();
    // Escalate if the helper does not exit on its own.
    const term = setTimeout(() => child.kill("SIGTERM"), 8_000);
    const kill = setTimeout(() => child.kill("SIGKILL"), 12_000);
    return exited.then(() => {
      clearTimeout(term);
      clearTimeout(kill);
      return { ok: true };
    });
  }

  /** PID of the running capture helper, if any (used by verification tooling). */
  helperPid(): number | undefined {
    return this.child?.pid;
  }

  isOwnRecording(videoPath: string): boolean {
    return this.recordings.has(videoPath);
  }

  dispose(): Promise<CommandResult> {
    return this.stopPreview();
  }
}

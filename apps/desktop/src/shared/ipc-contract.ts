import type { ReviewApi } from "./review-contract";

// The complete IPC surface between the renderer and the main process.
// Every channel is listed here; the preload exposes exactly these, and the
// main process validates every input it receives.

export const IPC = {
  getPermission: "capture:get-permission",
  requestPermission: "capture:request-permission",
  openPermissionSettings: "capture:open-permission-settings",
  listWindows: "capture:list-windows",
  startPreview: "capture:start-preview",
  stopPreview: "capture:stop-preview",
  startRecording: "capture:start-recording",
  stopRecording: "capture:stop-recording",
  revealRecording: "capture:reveal-recording",
  event: "capture:event",
} as const;

export type PermissionState = {
  /** Whether the capture helper may capture windows. */
  granted: boolean;
  /** False when the native helper is missing or failed to run. */
  helperAvailable: boolean;
  /** Human-readable problem when helperAvailable is false. */
  helperError?: string;
};

export type CaptureWindow = {
  id: number;
  title: string;
  appName: string;
  bundleId: string;
  pid: number;
  width: number;
  height: number;
  isOnScreen: boolean;
  /** Set when the window must not be captured (a poker platform that has not approved recording). */
  blockedReason?: string;
};

export type ListWindowsResult =
  | { ok: true; windows: CaptureWindow[] }
  | { ok: false; error: CaptureError };

export type CaptureErrorCode =
  | "permission_denied"
  | "helper_missing"
  | "helper_crashed"
  | "window_not_found"
  | "window_blocked"
  | "window_closed"
  | "capture_failed"
  | "capture_interrupted"
  | "recording_failed"
  | "invalid_state"
  | "invalid_input";

export type CaptureError = { code: CaptureErrorCode; message: string };

/** A period of more than 1 s with no new frame in a recording. */
export type RecordingGap = {
  afterFrame: number;
  beforeFrame: number;
  startPtsSec: number;
  endPtsSec: number;
  durationSec: number;
  startWallClockMs: number;
  endWallClockMs: number;
};

export type RecordingResult = {
  videoPath: string;
  timestampsPath: string;
  /** Session events (lock, sleep, wake...) logged during the recording. */
  eventsPath?: string;
  gaps?: RecordingGap[];
  framesWritten: number;
  framesDropped: number;
  durationSec: number;
  width: number;
  height: number;
  bytes?: number;
  playable: boolean;
  error?: string;
};

export type CaptureStats = {
  fps: number;
  width: number;
  height: number;
  framesCaptured: number;
  framesIdle: number;
  helperCpuPercent: number;
  secondsSinceLastFrame: number;
  recording: boolean;
  recordingSeconds?: number;
  framesWritten?: number;
  framesDropped?: number;
};

export type CaptureStatus = "idle" | "starting" | "previewing" | "recording" | "stopping";

export type CaptureEvent =
  | { type: "status"; status: CaptureStatus; window?: CaptureWindow }
  | { type: "preview"; dataUrl: string; frameIndex: number }
  | { type: "stats"; stats: CaptureStats }
  | { type: "recordingStarted"; videoPath: string; width: number; height: number }
  | { type: "recordingStopped"; result: RecordingResult }
  | { type: "error"; error: CaptureError };

export type CommandResult = { ok: true } | { ok: false; error: CaptureError };

/** The API the preload exposes to the renderer as `window.pokerVision`. */
export type PokerVisionApi = {
  getPermission(): Promise<PermissionState>;
  requestPermission(): Promise<PermissionState>;
  openPermissionSettings(): Promise<void>;
  listWindows(): Promise<ListWindowsResult>;
  startPreview(windowId: number): Promise<CommandResult>;
  stopPreview(): Promise<CommandResult>;
  startRecording(): Promise<CommandResult>;
  stopRecording(): Promise<CommandResult>;
  revealRecording(videoPath: string): Promise<CommandResult>;
  onCaptureEvent(listener: (event: CaptureEvent) => void): () => void;
  /** Recording review with card recognition. */
  review: ReviewApi;
};

// ---- Input validation (used by the main process) ----

const MAX_WINDOW_ID = 0xffffffff;

export function parseWindowId(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= MAX_WINDOW_ID ? value : null;
}

export function parseRecordingPath(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= 4096 && !value.includes("\0") ? value : null;
}

/** Windows that must not be selectable because the platform has not approved recording. */
export function blockedReasonFor(window: Pick<CaptureWindow, "title" | "appName" | "bundleId">): string | undefined {
  const haystack = `${window.title} ${window.appName} ${window.bundleId}`.toLowerCase();
  if (/global\s*poker|globalpoker/.test(haystack)) {
    return "This poker platform has not approved recording, so its windows cannot be captured.";
  }
  return undefined;
}

// Parsing of the NDJSON messages the Swift helper (pv-capture) writes to stdout.
// Anything that does not match a known shape is rejected, never guessed.
import type { RecordingGap } from "../shared/ipc-contract.js";

export type HelperMessage =
  | { type: "permission"; granted: boolean }
  | { type: "windows"; windows: HelperWindow[] }
  | { type: "started"; windowId: number; width: number; height: number; maxFps: number }
  | { type: "preview"; jpegBase64: string; frameIndex: number; hostTimeSec: number }
  | {
      type: "stats";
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
    }
  | { type: "recordingStarted"; videoPath: string; timestampsPath: string; width: number; height: number }
  | {
      type: "recordingStopped";
      videoPath: string;
      timestampsPath: string;
      framesWritten: number;
      framesDropped: number;
      durationSec: number;
      width: number;
      height: number;
      bytes?: number;
      playable: boolean;
      error?: string;
      eventsPath?: string;
      gaps?: RecordingGap[];
    }
  | { type: "systemEvent"; event: string; wallClockMs: number }
  | { type: "windowClosed"; windowId: number }
  | { type: "stopped"; reason: string }
  | { type: "error"; code: string; message: string };

export type HelperWindow = {
  id: number;
  title: string;
  appName: string;
  bundleId: string;
  pid: number;
  width: number;
  height: number;
  isOnScreen: boolean;
};

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const str = (v: unknown): v is string => typeof v === "string";
const bool = (v: unknown): v is boolean => typeof v === "boolean";
const optNum = (v: unknown) => v === undefined || num(v);
const optStr = (v: unknown) => v === undefined || str(v);

const GAP_FIELDS = ["afterFrame", "beforeFrame", "startPtsSec", "endPtsSec", "durationSec", "startWallClockMs", "endWallClockMs"] as const;
function isGap(v: unknown): v is RecordingGap {
  return isObj(v) && GAP_FIELDS.every((k) => num(v[k]));
}

function isWindow(v: unknown): v is HelperWindow {
  return (
    isObj(v) &&
    num(v.id) &&
    str(v.title) &&
    str(v.appName) &&
    str(v.bundleId) &&
    num(v.pid) &&
    num(v.width) &&
    num(v.height) &&
    bool(v.isOnScreen)
  );
}

export function parseHelperLine(line: string): HelperMessage | null {
  let v: unknown;
  try {
    v = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isObj(v) || !str(v.type)) return null;

  switch (v.type) {
    case "permission":
      return bool(v.granted) ? { type: "permission", granted: v.granted } : null;
    case "windows":
      return Array.isArray(v.windows) && v.windows.every(isWindow)
        ? { type: "windows", windows: v.windows }
        : null;
    case "started":
      return num(v.windowId) && num(v.width) && num(v.height) && num(v.maxFps)
        ? { type: "started", windowId: v.windowId, width: v.width, height: v.height, maxFps: v.maxFps }
        : null;
    case "preview":
      return str(v.jpegBase64) && num(v.frameIndex) && num(v.hostTimeSec)
        ? { type: "preview", jpegBase64: v.jpegBase64, frameIndex: v.frameIndex, hostTimeSec: v.hostTimeSec }
        : null;
    case "stats":
      if (
        !(
          num(v.fps) &&
          num(v.width) &&
          num(v.height) &&
          num(v.framesCaptured) &&
          num(v.framesIdle) &&
          num(v.helperCpuPercent) &&
          num(v.secondsSinceLastFrame) &&
          bool(v.recording) &&
          optNum(v.recordingSeconds) &&
          optNum(v.framesWritten) &&
          optNum(v.framesDropped)
        )
      )
        return null;
      return v as HelperMessage;
    case "recordingStarted":
      return str(v.videoPath) && str(v.timestampsPath) && num(v.width) && num(v.height)
        ? {
            type: "recordingStarted",
            videoPath: v.videoPath,
            timestampsPath: v.timestampsPath,
            width: v.width,
            height: v.height,
          }
        : null;
    case "recordingStopped":
      if (
        !(
          str(v.videoPath) &&
          str(v.timestampsPath) &&
          num(v.framesWritten) &&
          num(v.framesDropped) &&
          num(v.durationSec) &&
          num(v.width) &&
          num(v.height) &&
          optNum(v.bytes) &&
          bool(v.playable) &&
          optStr(v.error) &&
          optStr(v.eventsPath) &&
          (v.gaps === undefined || (Array.isArray(v.gaps) && v.gaps.every(isGap)))
        )
      )
        return null;
      return v as HelperMessage;
    case "systemEvent":
      return str(v.event) && num(v.wallClockMs) ? { type: "systemEvent", event: v.event, wallClockMs: v.wallClockMs } : null;
    case "windowClosed":
      return num(v.windowId) ? { type: "windowClosed", windowId: v.windowId } : null;
    case "stopped":
      return str(v.reason) ? { type: "stopped", reason: v.reason } : null;
    case "error":
      return str(v.code) && str(v.message) ? { type: "error", code: v.code, message: v.message } : null;
    default:
      return null;
  }
}

/** Splits a byte stream into complete lines, keeping any partial tail. */
export class LineSplitter {
  private buffer = "";

  push(chunk: string): string[] {
    this.buffer += chunk;
    const parts = this.buffer.split("\n");
    this.buffer = parts.pop() ?? "";
    return parts.filter((line) => line.length > 0);
  }
}

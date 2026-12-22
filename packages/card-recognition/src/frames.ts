// Frame extraction: decodes the frames of a PokerVision recording, paired with
// the timestamps from its frames.ndjson sidecar. Pixels and timestamps only.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import type { RgbImage } from "./image";

export type FrameTime = { frame: number; ptsSec: number; wallClockMs: number };
export type DecodedFrame = FrameTime & { image: RgbImage };

export function sidecarPath(recording: string): string {
  return recording.replace(/\.mov$|\.mp4$/i, ".frames.ndjson");
}

export function readFrameTimes(recording: string): FrameTime[] {
  const path = sidecarPath(recording);
  if (!existsSync(path)) throw new Error(`Frame timestamps not found: ${path}`);
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => {
      const o = JSON.parse(l) as Partial<FrameTime>;
      if (typeof o.frame !== "number" || typeof o.ptsSec !== "number" || typeof o.wallClockMs !== "number")
        throw new Error(`Bad sidecar line: ${l}`);
      return { frame: o.frame, ptsSec: o.ptsSec, wallClockMs: o.wallClockMs };
    });
}


/**
 * Decodes every frame (variable frame rate preserved: one output per stored
 * frame) and calls `onFrame` in order. Frame i is paired with sidecar line i;
 * a count mismatch is an error, so no frame is ever invented or dropped.
 */
export async function decodeFrames(
  recording: string,
  onFrame: (frame: DecodedFrame) => Promise<void> | void,
  options: { from?: number; to?: number } = {},
): Promise<number> {
  const times = readFrameTimes(recording);
  const { width, height } = await probeSize(recording);
  const frameBytes = width * height * 3;
  const proc = spawn("ffmpeg", ["-v", "error", "-i", recording, "-map", "0:v:0", "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  proc.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
  // Fill one frame buffer at a time (no repeated concatenation).
  let frame = new Uint8Array(frameBytes);
  let filled = 0;
  let index = 0;
  for await (const chunk of proc.stdout as AsyncIterable<Buffer>) {
    let off = 0;
    while (off < chunk.length) {
      const n = Math.min(frameBytes - filled, chunk.length - off);
      frame.set(chunk.subarray(off, off + n), filled);
      filled += n;
      off += n;
      if (filled === frameBytes) {
        const t = times[index];
        if (!t) throw new Error(`Video has more frames than its sidecar (${times.length})`);
        if ((options.from === undefined || index >= options.from) && (options.to === undefined || index <= options.to))
          await onFrame({ ...t, image: { width, height, data: frame } });
        frame = new Uint8Array(frameBytes);
        filled = 0;
        index++;
      }
    }
  }
  const code: number = await new Promise((r) => (proc.exitCode !== null ? r(proc.exitCode) : proc.on("close", (c) => r(c ?? 0))));
  if (code !== 0) throw new Error(`ffmpeg failed (${code}): ${stderr}`);
  if (index !== times.length) throw new Error(`Decoded ${index} frames but the sidecar lists ${times.length}`);
  return index;
}

export async function probeSize(recording: string): Promise<{ width: number; height: number }> {
  const proc = spawn("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", recording]);
  let out = "";
  for await (const d of proc.stdout as AsyncIterable<Buffer>) out += d.toString();
  const [w, h] = out.trim().split(",").map(Number);
  if (!w || !h) throw new Error(`ffprobe could not read the size of ${recording}`);
  return { width: w, height: h };
}

/** Decodes one frame (by sidecar index) as an RGB image, seeking by its timestamp. */
export async function decodeFrame(recording: string, frameIndex: number): Promise<DecodedFrame> {
  const t = readFrameTimes(recording)[frameIndex];
  if (!t) throw new Error(`Frame ${frameIndex} is not in the sidecar`);
  const { width, height } = await probeSize(recording);
  // Seek slightly before the frame's timestamp and take the first frame at or after it.
  const proc = spawn("ffmpeg", ["-v", "error", "-ss", Math.max(0, t.ptsSec - 0.0005).toFixed(4), "-i", recording, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  const chunks: Buffer[] = [];
  for await (const d of proc.stdout as AsyncIterable<Buffer>) chunks.push(d);
  const buf = Buffer.concat(chunks);
  if (buf.length < width * height * 3) throw new Error(`Could not decode frame ${frameIndex}`);
  return { ...t, image: { width, height, data: new Uint8Array(buf.subarray(0, width * height * 3)) } };
}

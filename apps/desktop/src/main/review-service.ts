// Opens recordings for review, runs card and amount recognition in a separate process and
// serves individual frames. Only recordings the user picked in the open dialog,
// or ones this app recorded, can be opened.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import type { RecognitionOutput } from "@poker-vision/card-recognition";
import type { NumbersOutput } from "@poker-vision/numeric-recognition";
import type { OpenedRecording, ReviewProgress, ReviewRecognition, ReviewResult } from "../shared/review-contract";
import { parseFrameIndex } from "../shared/review-contract";

export type ReviewServiceOptions = {
  /** Node-compatible executable and script for the recognition worker. */
  workerCommand: { exec: string; script: string; env: NodeJS.ProcessEnv };
  profilePath: string;
  templatesPath: string;
  numberProfilePath: string;
  numberTemplatesPath: string;
  ffmpeg?: string;
  ffprobe?: string;
  onProgress: (p: ReviewProgress) => void;
};

const fail = <T>(code: "invalid_input" | "not_found" | "decode_failed" | "recognition_failed" | "busy", message: string): ReviewResult<T> => ({ ok: false, error: { code, message } });

export class ReviewService {
  private current: OpenedRecording | null = null;
  private running = false;
  constructor(private readonly o: ReviewServiceOptions) {}

  static cardsPath(recording: string): string {
    return recording.replace(/\.mov$|\.mp4$/i, ".cards.json");
  }

  static numbersPath(recording: string): string {
    return recording.replace(/\.mov$|\.mp4$/i, ".numbers.json");
  }

  /** A saved result is used only when it was made from this recording (same frame count). */
  private static saved<T extends { frameCount: number }>(path: string, frameCount: number): T | null {
    if (!existsSync(path)) return null;
    try {
      const r = JSON.parse(readFileSync(path, "utf8")) as T;
      return r.frameCount === frameCount ? r : null;
    } catch {
      return null;
    }
  }

  async open(path: string): Promise<ReviewResult<OpenedRecording>> {
    if (!/\.(mov|mp4)$/i.test(path) || !existsSync(path) || !statSync(path).isFile()) return fail("not_found", "Not a recording file");
    const sidecar = path.replace(/\.mov$|\.mp4$/i, ".frames.ndjson");
    if (!existsSync(sidecar)) return fail("not_found", `Frame timestamps (${basename(sidecar)}) not found next to the recording`);
    const frames = readFileSync(sidecar, "utf8").split("\n").filter((l) => l.trim()).map((l) => {
      const o = JSON.parse(l) as { frame: number; ptsSec: number; wallClockMs: number };
      return { frame: o.frame, ptsSec: o.ptsSec, wallClockMs: o.wallClockMs };
    });
    const size = await this.probe(path);
    if (!size) return fail("decode_failed", "ffprobe could not read the recording (is ffmpeg installed?)");
    const recognition = ReviewService.saved<RecognitionOutput>(ReviewService.cardsPath(path), frames.length);
    const numbers = ReviewService.saved<NumbersOutput>(ReviewService.numbersPath(path), frames.length);
    this.current = { path, name: basename(path), frameCount: frames.length, width: size.width, height: size.height, durationSec: size.durationSec, frames, recognition, numbers };
    return { ok: true, value: this.current };
  }

  async frame(index: unknown): Promise<ReviewResult<{ frame: number; dataUrl: string }>> {
    const cur = this.current;
    if (!cur) return fail("invalid_input", "No recording open");
    const i = parseFrameIndex(index, cur.frameCount);
    if (i === null) return fail("invalid_input", "Frame index out of range");
    const t = cur.frames[i] as { ptsSec: number };
    const png = await this.run(this.o.ffmpeg ?? "ffmpeg", ["-v", "error", "-ss", Math.max(0, t.ptsSec - 0.0005).toFixed(4), "-i", cur.path, "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "-"]);
    if (!png || png.length < 100) return fail("decode_failed", `Could not decode frame ${i}`);
    return { ok: true, value: { frame: i, dataUrl: `data:image/png;base64,${png.toString("base64")}` } };
  }

  async recognize(): Promise<ReviewResult<ReviewRecognition>> {
    const cur = this.current;
    if (!cur) return fail("invalid_input", "No recording open");
    if (this.running) return fail("busy", "Recognition is already running");
    this.running = true;
    try {
      const out = ReviewService.cardsPath(cur.path);
      const numbersOut = ReviewService.numbersPath(cur.path);
      const args = [this.o.workerCommand.script, cur.path, out, this.o.profilePath, this.o.templatesPath, numbersOut, this.o.numberProfilePath, this.o.numberTemplatesPath];
      const proc = spawn(this.o.workerCommand.exec, args, {
        env: this.o.workerCommand.env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let err = "";
      let buf = "";
      proc.stderr.on("data", (d: Buffer) => (err += d.toString()));
      proc.stdout.on("data", (d: Buffer) => {
        buf += d.toString();
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          try {
            const m = JSON.parse(line) as { type: string; phase?: string; done?: number; total?: number };
            if (m.type === "progress" && typeof m.done === "number" && typeof m.total === "number")
              this.o.onProgress({ phase: m.phase === "amounts" ? "amounts" : "cards", done: m.done, total: m.total });
          } catch {
            /* ignore non-JSON output */
          }
        }
      });
      const code: number = await new Promise((r) => proc.on("close", (c) => r(c ?? 1)));
      if (code !== 0 || !existsSync(out) || !existsSync(numbersOut))
        return fail("recognition_failed", err.trim().split("\n").slice(-3).join(" ") || `worker exited with ${code}`);
      const cards = JSON.parse(readFileSync(out, "utf8")) as RecognitionOutput;
      const numbers = JSON.parse(readFileSync(numbersOut, "utf8")) as NumbersOutput;
      cur.recognition = cards;
      cur.numbers = numbers;
      return { ok: true, value: { cards, numbers } };
    } finally {
      this.running = false;
    }
  }

  private async probe(path: string): Promise<{ width: number; height: number; durationSec: number } | null> {
    const out = await this.run(this.o.ffprobe ?? "ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration", "-of", "json", path]);
    if (!out) return null;
    try {
      const j = JSON.parse(out.toString()) as { streams?: { width: number; height: number }[]; format?: { duration?: string } };
      const s = j.streams?.[0];
      return s ? { width: s.width, height: s.height, durationSec: Number(j.format?.duration ?? 0) } : null;
    } catch {
      return null;
    }
  }

  private run(cmd: string, args: string[]): Promise<Buffer | null> {
    return new Promise((resolveP) => {
      const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "ignore"] });
      const chunks: Buffer[] = [];
      p.stdout.on("data", (d: Buffer) => chunks.push(d));
      p.on("error", () => resolveP(null));
      p.on("close", (c) => resolveP(c === 0 ? Buffer.concat(chunks) : null));
    });
  }
}

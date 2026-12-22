// Builds digit and separator templates from the TEMPLATE split only.
//   pnpm numbers:build-templates [--root DIR] [--out templates.json]
// One sample per table state and line (repeated frames are not re-used), taken
// well after the state's paint so fades have finished.
//
// Exemplars are kept per font, character, capture scale and blur level, so
// templates of different sharpness are never averaged together. Blur levels a
// recording lacks are added by blurring its lines further with a Gaussian
// (CSS blur(r) is a Gaussian of standard deviation r): from blur b0 to level
// b, sigma = sqrt(b^2 - b0^2) CSS px times the capture scale.
export const BLUR_LEVELS = [0, 0.5, 0.8];
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { decodeFrames, ncc, type RgbImage } from "@poker-vision/card-recognition";
import {
  calibrateNumbers, DEFAULT_THRESHOLDS, GLYPHS, glyphFeature, inkLine, lineRegions, lineRuns, loadNumberProfile, pixelBounds,
  saveNumberTemplates, splitToCount, templateDir, type GlyphExemplar, type GlyphLabel, type NumberTemplateSet,
} from "@poker-vision/numeric-recognition";
import { DEFAULT_NUMBERS_DATASET, listSplit } from "./dataset";
import { expectedLineChars } from "./number-lines";
import { NumberTimeline } from "./number-truth";

const args = process.argv.slice(2);
const root = args.includes("--root") ? (args[args.indexOf("--root") + 1] as string) : DEFAULT_NUMBERS_DATASET;
const out = args.includes("--out") ? (args[args.indexOf("--out") + 1] as string) : join(templateDir(), "sim-table-v1-numbers.json");
const items = listSplit(root, "templates");
if (!items.length) throw new Error(`No template recordings in ${root}/templates`);
const profile = loadNumberProfile();
const regions = lineRegions(profile);

type Sample = { ink: Float32Array; aspect: number };
const samples = new Map<string, Sample[]>();
const stats = { states: 0, lines: 0, used: 0, skippedSplit: 0, skippedCount: 0 };

/** The frame to sample for each table state: past its paint and fade (fade + 70 ms) and outside the 120 ms before the next one. */
function targets(t: NumberTimeline): { at: number; until: number }[] {
  return t.run.states.map((s, k) => {
    const next = (t.run.states[k + 1] as { wallClockMs: number } | undefined)?.wallClockMs ?? t.run.runEndMs ?? s.wallClockMs + 1000;
    return { at: s.wallClockMs + t.run.fadeMs + 70, until: next - 130 };
  });
}

/** Gaussian blur of an image crop (separable, edges clamped). */
function gaussian(img: RgbImage, sigma: number): RgbImage {
  if (sigma <= 0) return img;
  const r = Math.ceil(3 * sigma);
  const k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
  const sum = k.reduce((a, b) => a + b, 0);
  const { width: w, height: h } = img;
  const pass = (src: Float32Array, dx: number, dy: number) => {
    const out = new Float32Array(src.length);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        for (let c = 0; c < 3; c++) {
          let v = 0;
          for (let i = -r; i <= r; i++) {
            const xx = Math.min(w - 1, Math.max(0, x + i * dx));
            const yy = Math.min(h - 1, Math.max(0, y + i * dy));
            v += (src[(yy * w + xx) * 3 + c] as number) * (k[i + r] as number);
          }
          out[(y * w + x) * 3 + c] = v / sum;
        }
    return out;
  };
  const blurred = pass(pass(Float32Array.from(img.data), 1, 0), 0, 1);
  return { width: w, height: h, data: Uint8Array.from(blurred, (v) => Math.round(v)) };
}

function cropImage(img: RgbImage, x0: number, y0: number, x1: number, y1: number): RgbImage {
  const w = x1 - x0;
  const h = y1 - y0;
  const data = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) data.set(img.data.subarray(((y0 + y) * img.width + x0) * 3, ((y0 + y) * img.width + x1) * 3), y * w * 3);
  return { width: w, height: h, data };
}

const perLevel: Record<string, number> = {};
for (const item of items) {
  const truth = NumberTimeline.load(item.runDir);
  const specPath = join(dirname(item.recording), "spec.json");
  const nativeBlur: number = existsSync(specPath) ? (JSON.parse(readFileSync(specPath, "utf8")).blur ?? 0) : 0;
  const ts = targets(truth);
  const done = new Set<number>();
  await decodeFrames(item.recording, (f) => {
    const k = truth.stateIndexAt(f.wallClockMs);
    const t = ts[k];
    if (k < 0 || !t || done.has(k) || f.wallClockMs < t.at || f.wallClockMs > t.until) return;
    done.add(k);
    stats.states++;
    const cal = calibrateNumbers(profile, f.image);
    const bucket = Math.round(cal.scale * 5) / 5;
    for (const region of regions) {
      const chars = expectedLineChars(region, truth.fieldsOf(k));
      if (!chars) continue;
      stats.lines++;
      const b = pixelBounds(cal, region.region);
      const pad = Math.ceil(3 * 0.8 * cal.scale) + 2;
      const c = { x0: Math.max(0, b.x0 - pad), y0: Math.max(0, b.y0 - pad), x1: Math.min(f.image.width, b.x1 + pad), y1: Math.min(f.image.height, b.y1 + pad) };
      const crop = cropImage(f.image, c.x0, c.y0, c.x1, c.y1);
      const inner = { x0: b.x0 - c.x0, y0: b.y0 - c.y0, x1: b.x1 - c.x0, y1: b.y1 - c.y0 };
      for (const level of BLUR_LEVELS) {
        if (level < nativeBlur) continue;
        const img = gaussian(crop, Math.sqrt(level * level - nativeBlur * nativeBlur) * cal.scale);
        const line = inkLine(img, inner, region.leadingChip, cal.scale);
        if (!line) continue;
        const runs = lineRuns(line, region, cal);
        if (runs.length > chars.length) {
          stats.skippedCount++;
          continue;
        }
        const pieces = splitToCount(line, runs, chars.length);
        if (!pieces) {
          stats.skippedSplit++;
          continue;
        }
        stats.used++;
        perLevel[`${level}${level === nativeBlur ? "" : "-synthetic"}`] = (perLevel[`${level}${level === nativeBlur ? "" : "-synthetic"}`] ?? 0) + 1;
        pieces.forEach((g, i) => {
          const ch = chars[i] as string;
          if (!(GLYPHS as readonly string[]).includes(ch)) return;
          const key = `${region.font}|${ch}|${bucket}|${level}`;
          const list = samples.get(key) ?? [];
          list.push(glyphFeature(line, g));
          samples.set(key, list);
        });
      }
    }
  });
}

function mean(list: Sample[]): Sample {
  const ink = new Float32Array((list[0] as Sample).ink.length);
  let aspect = 0;
  for (const s of list) {
    for (let i = 0; i < ink.length; i++) ink[i] = (ink[i] as number) + (s.ink[i] as number) / list.length;
    aspect += s.aspect / list.length;
  }
  return { ink, aspect };
}

const exemplars: GlyphExemplar[] = [];
const report: Record<string, { samples: number; kept: number }> = {};
for (const [key, list] of [...samples.entries()].sort()) {
  const [font, label, scale, blur] = key.split("|") as [string, string, string, string];
  // Drop mis-split samples: far from the first average.
  const m0 = mean(list);
  const kept = list.filter((s) => ncc(s.ink, m0.ink) >= 0.85);
  report[key] = { samples: list.length, kept: kept.length };
  if (kept.length < 3) continue;
  const m = mean(kept);
  exemplars.push({
    font: font as GlyphExemplar["font"], label: label as GlyphLabel, scale: Number(scale), blur: Number(blur), aspect: Math.round(m.aspect * 1e4) / 1e4,
    ink: Array.from(m.ink, (v) => Math.round(v * 1000) / 1000), samples: kept.length,
  });
}
const set: NumberTemplateSet = {
  profile: profile.id,
  source: `${root} (templates split: ${items.map((i) => i.name).join(", ")})`,
  createdAt: new Date().toISOString(),
  exemplars,
  thresholds: { ...DEFAULT_THRESHOLDS },
};
saveNumberTemplates(set, out);
writeFileSync(join(root, "number-template-build.json"), `${JSON.stringify({ stats, linesPerBlurLevel: perLevel, report, exemplars: exemplars.length }, null, 2)}\n`);
console.log(JSON.stringify(stats), `${exemplars.length} exemplars ->`, out);
const missing = ["pot", "total", "stack", "bet"].flatMap((font) => GLYPHS.filter((g) => !exemplars.some((e) => e.font === font && e.label === g)).map((g) => `${font}:${g}`));
if (missing.length) console.log(`no exemplar for: ${missing.join(" ")}`);

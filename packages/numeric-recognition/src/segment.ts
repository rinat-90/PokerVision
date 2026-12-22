// Text-line preprocessing and segmentation: ink map relative to the local
// background, optional leading chip, glyph columns and word gaps.
import type { RgbImage } from "@poker-vision/card-recognition";

export type InkLine = {
  /** Pixel bounds of the line region in the frame. */
  x0: number;
  y0: number;
  width: number;
  height: number;
  /** Ink 0..1 per pixel (row-major, width x height). */
  ink: Float32Array;
  /** Brightness contrast between text and background, 0-255. */
  contrast: number;
  /** First column that may hold text (after a leading chip), relative to x0. */
  textStart: number;
};
export type GlyphBox = { x0: number; x1: number; y0: number; y1: number; mass: number };
export type Word = { glyphs: GlyphBox[]; x0: number; x1: number };

/** Below this contrast between the brightest text and the background, the region holds no text. */
export const MIN_CONTRAST = 40;
/** A pixel belongs to a glyph from this ink level (anti-aliased edges are partial). */
export const INK_ON = 0.5;

const lum = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;
const isChipRed = (r: number, g: number, b: number) => r > 140 && r - g > 70 && r - b > 50;

/**
 * Builds the ink map of a region. The background is the median brightness of
 * the usable part of the region and the text level its 99.5th percentile, so
 * dimmed text (folded seats, fading amounts) normalises the same way.
 * With `leadingChip`, everything up to just past the chip is ignored; no chip
 * means there is no bet (returns null).
 */
export function inkLine(img: RgbImage, b: { x0: number; y0: number; x1: number; y1: number }, leadingChip: boolean, scale: number): InkLine | null {
  const width = b.x1 - b.x0;
  const height = b.y1 - b.y0;
  if (width <= 4 || height <= 4) return null;
  const L = new Float32Array(width * height);
  const redCols = new Int32Array(width);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = ((b.y0 + y) * img.width + b.x0 + x) * 3;
      const r = img.data[i] ?? 0;
      const g = img.data[i + 1] ?? 0;
      const bl = img.data[i + 2] ?? 0;
      L[y * width + x] = lum(r, g, bl);
      if (leadingChip && isChipRed(r, g, bl)) redCols[x] = (redCols[x] as number) + 1;
    }
  let textStart = 0;
  if (leadingChip) {
    // The chip is the leftmost red cluster (red further right, such as an action badge, is not the chip).
    let first = 0;
    while (first < width && redCols[first] === 0) first++;
    let chipMax = first;
    let chipCount = 0;
    const maxGap = Math.max(2, Math.round(3 * scale));
    for (let x = first; x < width && x - chipMax <= maxGap; x++)
      if ((redCols[x] as number) > 0) {
        chipMax = x;
        chipCount += redCols[x] as number;
      }
    // The chip's red centre is about 14 points across; require a good part of it.
    if (first >= width || chipCount < 0.25 * (14 * scale) ** 2) return null;
    // Past the chip's white border (4 pt) and gap, but before the amount (12 pt after the chip).
    textStart = Math.min(width, Math.round(chipMax + 7 * scale));
  }
  const values: number[] = [];
  for (let y = 0; y < height; y++) for (let x = textStart; x < width; x++) values.push(L[y * width + x] as number);
  if (values.length === 0) return null;
  values.sort((p, q) => p - q);
  const bg = values[Math.floor(values.length / 2)] as number;
  const hi = values[Math.min(values.length - 1, Math.floor(values.length * 0.995))] as number;
  const contrast = hi - bg;
  const ink = new Float32Array(width * height);
  if (contrast >= MIN_CONTRAST)
    for (let y = 0; y < height; y++)
      for (let x = textStart; x < width; x++) {
        const v = ((L[y * width + x] as number) - bg) / contrast;
        ink[y * width + x] = v <= 0 ? 0 : v >= 1 ? 1 : v;
      }
  return { x0: b.x0, y0: b.y0, width, height, ink, contrast, textStart };
}

/** Glyphs = runs of columns that contain ink; tiny specks are dropped. */
export function glyphBoxes(line: InkLine): GlyphBox[] {
  const { width, height, ink } = line;
  const out: GlyphBox[] = [];
  let start = -1;
  const colHas = (x: number) => {
    for (let y = 0; y < height; y++) if ((ink[y * width + x] as number) >= INK_ON) return true;
    return false;
  };
  for (let x = line.textStart; x <= width; x++) {
    const on = x < width && colHas(x);
    if (on && start < 0) start = x;
    if (!on && start >= 0) {
      let y0 = height;
      let y1 = -1;
      let mass = 0;
      for (let xx = start; xx < x; xx++)
        for (let y = 0; y < height; y++) {
          const v = ink[y * width + xx] as number;
          mass += v;
          if (v >= INK_ON) {
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
          }
        }
      // Specks smaller than a period are noise from compression.
      if (mass >= 0.004 * height * height) out.push({ x0: start, x1: x - 1, y0, y1, mass });
      start = -1;
    }
  }
  return out;
}

/** Splits glyphs into words where the gap is wider than `gapFraction` of the line height. */
export function words(glyphs: GlyphBox[], height: number, gapFraction: number): Word[] {
  const out: Word[] = [];
  for (const g of glyphs) {
    const last = out.at(-1);
    if (last && g.x0 - last.x1 - 1 <= gapFraction * height) {
      last.glyphs.push(g);
      last.x1 = g.x1;
    } else out.push({ glyphs: [g], x0: g.x0, x1: g.x1 });
  }
  return out;
}

/** Glyph image resampled to a fixed grid: its columns, and the full line height (so position in the line is kept). */
export const GLYPH_W = 16;
export const GLYPH_H = 32;
/** A glyph as a fixed grid: its own columns stretched to the width, the full line height. */
export function glyphFeature(line: InkLine, g: GlyphBox): { ink: Float32Array; aspect: number } {
  const out = new Float32Array(GLYPH_W * GLYPH_H);
  const gw = g.x1 - g.x0 + 1;
  const { width, height, ink } = line;
  for (let ty = 0; ty < GLYPH_H; ty++) {
    const sy0 = (ty * height) / GLYPH_H;
    const sy1 = ((ty + 1) * height) / GLYPH_H;
    for (let tx = 0; tx < GLYPH_W; tx++) {
      const sx0 = g.x0 + (tx * gw) / GLYPH_W;
      const sx1 = g.x0 + ((tx + 1) * gw) / GLYPH_W;
      let s = 0;
      let n = 0;
      for (let y = Math.floor(sy0); y < Math.ceil(sy1); y++)
        for (let x = Math.floor(sx0); x < Math.ceil(sx1); x++) {
          if (x < 0 || x >= width || y < 0 || y >= height) continue;
          // Area weights for partly covered source pixels.
          const wy = Math.min(y + 1, sy1) - Math.max(y, sy0);
          const wx = Math.min(x + 1, sx1) - Math.max(x, sx0);
          const w = wx * wy;
          if (w <= 0) continue;
          s += (ink[y * width + x] as number) * w;
          n += w;
        }
      out[ty * GLYPH_W + tx] = n ? s / n : 0;
    }
  }
  return { ink: out, aspect: gw / height };
}

/** Column ink sums of a glyph run. */
function columnSums(line: InkLine, g: GlyphBox): number[] {
  const sums: number[] = [];
  for (let x = g.x0; x <= g.x1; x++) {
    let s = 0;
    for (let y = 0; y < line.height; y++) s += line.ink[y * line.width + x] as number;
    sums.push(s);
  }
  return sums;
}

/**
 * Places where touching characters may meet inside a run: local minima of the
 * column ink that are much lighter than the run's typical column.
 */
export function cutCandidates(line: InkLine, g: GlyphBox): number[] {
  const sums = columnSums(line, g);
  const minPiece = Math.max(2, Math.round(0.06 * line.height));
  // Every local minimum of column ink is a candidate (blur makes the valleys
  // between touching digits shallow); template scores decide which to use.
  const out: number[] = [];
  for (let i = minPiece; i < sums.length - minPiece; i++) {
    const v = sums[i] as number;
    if (v <= (sums[i - 1] as number) && v <= (sums[i + 1] as number) && v < (sums[i - 1] as number) + (sums[i + 1] as number)) out.push(g.x0 + i);
  }
  // Plateaus give neighbouring candidates; keep the lightest of each cluster.
  const dedup = out.filter((x, i) => {
    const next = out[i + 1];
    return next === undefined || next - x > 1 || (sums[x - g.x0] as number) < (sums[next - g.x0] as number);
  });
  // Bound the work: at most about three candidates per character that could fit.
  const limit = Math.max(4, Math.ceil((3 * (g.x1 - g.x0 + 1)) / (0.3 * line.height)));
  if (dedup.length <= limit) return dedup;
  return [...dedup].sort((a, b) => (sums[a - g.x0] as number) - (sums[b - g.x0] as number)).slice(0, limit).sort((a, b) => a - b);
}

/** Sub-box of a run between two columns, with its own vertical extent. */
export function subBox(line: InkLine, x0: number, x1: number): GlyphBox | null {
  let y0 = line.height;
  let y1 = -1;
  let mass = 0;
  for (let x = x0; x <= x1; x++)
    for (let y = 0; y < line.height; y++) {
      const v = line.ink[y * line.width + x] as number;
      mass += v;
      if (v >= INK_ON) {
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  if (y1 < 0) return null;
  // Trim empty columns at the ends.
  const has = (x: number) => {
    for (let y = 0; y < line.height; y++) if ((line.ink[y * line.width + x] as number) >= INK_ON) return true;
    return false;
  };
  let a = x0;
  let b = x1;
  while (a < b && !has(a)) a++;
  while (b > a && !has(b)) b--;
  return { x0: a, x1: b, y0, y1, mass };
}

/**
 * Splits a run into characters. `score` rates a candidate character box; the
 * split (including no split) with the best total of (score - floor) wins, so
 * a cut is only made when both pieces look like characters.
 */
export function splitRun(line: InkLine, g: GlyphBox, score: (b: GlyphBox) => number, floor = 0.7): GlyphBox[] {
  const cuts = cutCandidates(line, g);
  if (cuts.length === 0) return [g];
  const bounds = [g.x0 - 1, ...cuts, g.x1 + 1];
  const n = bounds.length;
  const best: number[] = new Array(n).fill(Number.NEGATIVE_INFINITY);
  const from: number[] = new Array(n).fill(-1);
  const boxes = new Map<string, GlyphBox | null>();
  best[0] = 0;
  const maxW = 0.75 * line.height;
  for (let j = 1; j < n; j++)
    for (let i = 0; i < j; i++) {
      if (!Number.isFinite(best[i] as number)) continue;
      const a = (bounds[i] as number) + 1;
      const b = j === n - 1 ? g.x1 : (bounds[j] as number);
      if (b - a + 1 > maxW && !(i === 0 && j === n - 1)) continue;
      const key = `${a}:${b}`;
      if (!boxes.has(key)) boxes.set(key, subBox(line, a, b));
      const box = boxes.get(key);
      if (!box) continue;
      const v = (best[i] as number) + score(box) - floor;
      if (v > (best[j] as number)) {
        best[j] = v;
        from[j] = i;
      }
    }
  const out: GlyphBox[] = [];
  let j = n - 1;
  while (j > 0) {
    const i = from[j] as number;
    if (i < 0) return [g];
    const a = (bounds[i] as number) + 1;
    const b = j === n - 1 ? g.x1 : (bounds[j] as number);
    out.unshift(boxes.get(`${a}:${b}`) as GlyphBox);
    j = i;
  }
  return out;
}

/** Splits runs at their lightest cut candidates until there are `count` pieces (template building, where the text is known). */
export function splitToCount(line: InkLine, runs: GlyphBox[], count: number): GlyphBox[] | null {
  let pieces = [...runs];
  while (pieces.length < count) {
    let bestCut: { piece: number; x: number; v: number } | null = null;
    pieces.forEach((p, k) => {
      const sums = columnSums(line, p);
      for (const x of cutCandidates(line, p)) {
        const v = (sums[x - p.x0] as number) / (p.x1 - p.x0 + 1);
        if (!bestCut || v < bestCut.v) bestCut = { piece: k, x, v };
      }
    });
    if (!bestCut) return null;
    const { piece, x } = bestCut as { piece: number; x: number };
    const p = pieces[piece] as GlyphBox;
    const left = subBox(line, p.x0, x - 1);
    const right = subBox(line, x + 1, p.x1);
    if (!left || !right) return null;
    pieces = [...pieces.slice(0, piece), left, right, ...pieces.slice(piece + 1)];
  }
  return pieces.length === count ? pieces : null;
}

/**
 * Share of a region's pixels that differ clearly (any channel by more than
 * 24) from the region's median colour. An empty line on felt or on a seat
 * panel is nearly uniform; something drawn over it is not.
 */
export function nonUniformShare(img: RgbImage, b: { x0: number; y0: number; x1: number; y1: number }): number {
  const ch: number[][] = [[], [], []];
  for (let y = b.y0; y < b.y1; y++)
    for (let x = b.x0; x < b.x1; x++) {
      const i = (y * img.width + x) * 3;
      for (let c = 0; c < 3; c++) (ch[c] as number[]).push(img.data[i + c] ?? 0);
    }
  const n = (ch[0] as number[]).length;
  if (n === 0) return 0;
  const med = ch.map((v) => [...v].sort((p, q) => p - q)[Math.floor(n / 2)] as number);
  let off = 0;
  for (let k = 0; k < n; k++) if (ch.some((v, c) => Math.abs((v[k] as number) - (med[c] as number)) > 24)) off++;
  return off / n;
}

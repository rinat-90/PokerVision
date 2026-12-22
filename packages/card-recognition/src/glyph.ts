// Rank and suit segmentation: finds the rank and the small suit glyph in a
// card's index corner and normalises each to a fixed-size ink map.
import { crop, isPaper, type Rect, type RgbImage } from "./image";
import { isSlate } from "./slot";

export const RANK_SIZE = { w: 24, h: 32 } as const;
export const SUIT_SIZE = { w: 24, h: 24 } as const;

export type Glyph = { ink: Float32Array; aspect: number; box: Rect };
export type IndexGlyphs =
  | { ok: true; rank: Glyph; suit: Glyph; colour: "red" | "black"; redness: number; guardPaper: number }
  | { ok: false; reason: string; guardPaper: number };

/** Ink amount 0..1 (black and red ink are both dark in the green channel). */
const inkOf = (g: number) => Math.max(0, Math.min(1, (235 - g) / 180));

export function extractIndex(img: RgbImage, indexRect: Rect): IndexGlyphs {
  const c = crop(img, indexRect);
  const { width: w, height: h, data } = c;
  // 1. Guard: the border of the index area must be clean paper, and nothing
  //    lying over the card may reach into it.
  let guard = 0;
  let guardN = 0;
  let slate = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      const r = data[i] ?? 0;
      const g = data[i + 1] ?? 0;
      const b = data[i + 2] ?? 0;
      if (isSlate(r, g, b)) slate++;
      const edge = x < 2 || y < 2 || x >= w - 2;
      if (edge) {
        guardN++;
        if (isPaper(r, g, b)) guard++;
      }
    }
  const guardPaper = guardN ? guard / guardN : 0;
  if (guardPaper < 0.9) return { ok: false, reason: "index area not clean (covered or blended)", guardPaper };
  if (slate / (w * h) > 0.01) return { ok: false, reason: "object over the index area", guardPaper };

  // 2. Ink map and row profile. The area stops above the large centre suit.
  const ink = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) ink[i] = inkOf(data[i * 3 + 1] ?? 255);
  const colLimit = w;
  const rowInk = (y: number) => {
    let s = 0;
    for (let x = 0; x < colLimit; x++) if ((ink[y * w + x] ?? 0) > 0.45) s++;
    return s;
  };
  const blocks: { y0: number; y1: number }[] = [];
  let start = -1;
  for (let y = 0; y <= h; y++) {
    const on = y < h && rowInk(y) > 0;
    if (on && start < 0) start = y;
    if (!on && start >= 0) {
      if (y - start >= Math.max(3, h * 0.08)) blocks.push({ y0: start, y1: y });
      start = -1;
    }
  }
  if (blocks.length < 2) return { ok: false, reason: `expected rank and suit, found ${blocks.length} ink block(s)`, guardPaper };
  const rankBlock = blocks[0] as { y0: number; y1: number };
  const suitBlock = blocks[1] as { y0: number; y1: number };

  const glyph = (y0: number, y1: number, size: { w: number; h: number }): Glyph | null => {
    let x0 = colLimit;
    let x1 = -1;
    for (let y = y0; y < y1; y++)
      for (let x = 0; x < colLimit; x++)
        if ((ink[y * w + x] ?? 0) > 0.45) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
        }
    if (x1 < x0) return null;
    const bw = x1 - x0 + 1;
    const bh = y1 - y0;
    return { ink: resample(ink, w, { x: x0, y: y0, w: bw, h: bh }, size), aspect: bw / bh, box: { x: indexRect.x + x0, y: indexRect.y + y0, w: bw, h: bh } };
  };
  const rank = glyph(rankBlock.y0, rankBlock.y1, RANK_SIZE);
  const suit = glyph(suitBlock.y0, suitBlock.y1, SUIT_SIZE);
  if (!rank || !suit) return { ok: false, reason: "empty glyph", guardPaper };

  // 3. Colour from the strongly inked pixels of both glyphs.
  let red = 0;
  let strong = 0;
  for (const b of [rankBlock, suitBlock])
    for (let y = b.y0; y < b.y1; y++)
      for (let x = 0; x < colLimit; x++) {
        if ((ink[y * w + x] ?? 0) < 0.7) continue;
        const i = (y * w + x) * 3;
        strong++;
        if ((data[i] ?? 0) - (data[i + 1] ?? 0) > 80) red++;
      }
  const redness = strong ? red / strong : 0;
  if (redness > 0.2 && redness < 0.8) return { ok: false, reason: `ink colour unclear (${Math.round(redness * 100)}% red)`, guardPaper };
  return { ok: true, rank, suit, colour: redness >= 0.8 ? "red" : "black", redness, guardPaper };
}

/** Area-average resampling of a float map region to a fixed size. */
function resample(src: Float32Array, srcW: number, r: Rect, size: { w: number; h: number }): Float32Array {
  const out = new Float32Array(size.w * size.h);
  for (let ty = 0; ty < size.h; ty++)
    for (let tx = 0; tx < size.w; tx++) {
      const fx0 = r.x + (tx * r.w) / size.w;
      const fx1 = r.x + ((tx + 1) * r.w) / size.w;
      const fy0 = r.y + (ty * r.h) / size.h;
      const fy1 = r.y + ((ty + 1) * r.h) / size.h;
      let s = 0;
      let n = 0;
      for (let y = Math.floor(fy0); y < Math.max(Math.floor(fy0) + 1, Math.ceil(fy1)); y++)
        for (let x = Math.floor(fx0); x < Math.max(Math.floor(fx0) + 1, Math.ceil(fx1)); x++) {
          s += src[y * srcW + x] ?? 0;
          n++;
        }
      out[ty * size.w + tx] = n ? s / n : 0;
    }
  return out;
}

/** Zero-mean normalised cross-correlation of two equal-length maps (-1..1). */
export function ncc(a: Float32Array, b: Float32Array): number {
  const n = a.length;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i] ?? 0;
    mb += b[i] ?? 0;
  }
  ma /= n;
  mb /= n;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < n; i++) {
    const da = (a[i] ?? 0) - ma;
    const db = (b[i] ?? 0) - mb;
    sab += da * db;
    saa += da * da;
    sbb += db * db;
  }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : 0;
}

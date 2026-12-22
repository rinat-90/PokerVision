// Card-region detection: what occupies a card slot, judged from colour alone.
import { crop, isPaper, type Rect, type RgbImage } from "./image";

export type SlotState = "empty" | "faceDown" | "faceUp" | "unclear";
export type SlotMetrics = { paper: number; back: number; felt: number; slate: number; dark: number };

const isBack = (r: number, g: number, b: number) => b > 90 && b > r + 45 && b > g + 25;
/** Table background around the seats. */
const isDark = (r: number, g: number, b: number) => Math.max(r, g, b) < 50;
const isFelt = (r: number, g: number, b: number) => g > r + 25 && g >= b - 5 && g < 200;
/** The grey-blue of an object lying over a card (not card ink, which is neutral). */
export const isSlate = (r: number, g: number, b: number) => r >= 35 && r <= 110 && b - r >= 6 && b - r <= 30 && g >= r - 2 && b >= g;

export function slotMetrics(img: RgbImage, rect: Rect): SlotMetrics {
  // Inset to avoid the rounded corners and the shadow.
  const inset = { x: rect.x + rect.w * 0.06, y: rect.y + rect.h * 0.05, w: rect.w * 0.88, h: rect.h * 0.9 };
  const c = crop(img, inset);
  const m = { paper: 0, back: 0, felt: 0, slate: 0, dark: 0 };
  const n = c.width * c.height;
  for (let i = 0; i < n; i++) {
    const r = c.data[i * 3] ?? 0;
    const g = c.data[i * 3 + 1] ?? 0;
    const b = c.data[i * 3 + 2] ?? 0;
    if (isPaper(r, g, b)) m.paper++;
    else if (isBack(r, g, b)) m.back++;
    else if (isFelt(r, g, b)) m.felt++;
    else if (isSlate(r, g, b)) m.slate++;
    else if (isDark(r, g, b)) m.dark++;
  }
  if (n) for (const k of Object.keys(m) as (keyof SlotMetrics)[]) m[k] /= n;
  return m;
}

export function classifySlot(m: SlotMetrics): SlotState {
  if (m.paper >= 0.6) return "faceUp";
  if (m.back >= 0.45 && m.paper < 0.4) return "faceDown";
  if (m.felt + m.dark >= 0.85 && m.paper < 0.02 && m.back < 0.02) return "empty";
  return "unclear";
}

/** Card-like pixels (paper or back) in a rect: used to tell large hole cards from small ones. */
export function cardLike(img: RgbImage, rect: Rect): number {
  const c = crop(img, rect);
  const n = c.width * c.height;
  let k = 0;
  for (let i = 0; i < n; i++) {
    const r = c.data[i * 3] ?? 0;
    const g = c.data[i * 3 + 1] ?? 0;
    const b = c.data[i * 3 + 2] ?? 0;
    if (isPaper(r, g, b) || isBack(r, g, b)) k++;
  }
  return n ? k / n : 0;
}

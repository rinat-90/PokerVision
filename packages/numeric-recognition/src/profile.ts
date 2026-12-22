// Amount layout profile: where pot, stack and bet amounts are drawn, in
// window-content points. Layout data lives in profiles/*.json; this file only
// maps it to the pixels of a recording.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { calibrate, toPixels, type Calibration, type LayoutProfile, type Rect, type RgbImage } from "@poker-vision/card-recognition";

export type FontClass = "pot" | "total" | "stack" | "bet";
export type AmountFormat = "chips" | "cents";
export type FieldKind = "pot" | "stack" | "bet";

export type NumberProfile = {
  id: string;
  content: { width: number; height: number };
  titleBarMaxPoints: number;
  feltProbe: { x: number; y: number };
  tableCenter: { x: number; y: number };
  seats: { x: number; y: number }[];
  /** "Pot: X" line (or "Main pot: X   Side pot 1: Y ..."). */
  pot: { region: Rect; centerX: number; font: FontClass; maxSidePots: number };
  /** "Total pot: X" line. */
  total: { region: Rect; centerX: number; font: FontClass };
  /** Relative to the seat position. */
  stack: { dx: number; dy: number; w: number; h: number; centerDx: number; font: FontClass };
  /** Bets sit `towardCenter` of the way from the seat to the table centre; a chip precedes the amount. */
  bet: { towardCenter: number; dx: number; dy: number; w: number; h: number; centerDx: number; font: FontClass; leadingChip: boolean };
  formats: AmountFormat[];
};

/** One text line to read. Several fields can share a line (main and side pots). */
export type LineRegion = {
  id: string;
  /** Fields read from this line, in order. */
  fields: { id: string; kind: FieldKind }[];
  kind: "potLine" | "totalLine" | "stack" | "bet";
  font: FontClass;
  /** Region in content points; its height is the text band. */
  region: Rect;
  /** The text (line or amount) is centred on this x, in content points. */
  centerX: number;
  leadingChip: boolean;
};

export function profileDir(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", "profiles");
}

export function loadNumberProfile(idOrPath = "sim-table-v1-numbers"): NumberProfile {
  const path = idOrPath.endsWith(".json") ? idOrPath : join(profileDir(), `${idOrPath}.json`);
  return JSON.parse(readFileSync(path, "utf8")) as NumberProfile;
}

export function lineRegions(p: NumberProfile): LineRegion[] {
  const out: LineRegion[] = [
    {
      id: "pot-line",
      fields: [{ id: "pot-main", kind: "pot" }, ...Array.from({ length: p.pot.maxSidePots }, (_, i) => ({ id: `pot-side-${i + 1}`, kind: "pot" as const }))],
      kind: "potLine",
      font: p.pot.font,
      region: p.pot.region,
      centerX: p.pot.centerX,
      leadingChip: false,
    },
    { id: "total-line", fields: [{ id: "pot-total", kind: "pot" }], kind: "totalLine", font: p.total.font, region: p.total.region, centerX: p.total.centerX, leadingChip: false },
  ];
  p.seats.forEach((s, seat) => {
    out.push({
      id: `seat-${seat}-stack`,
      fields: [{ id: `seat-${seat}-stack`, kind: "stack" }],
      kind: "stack",
      font: p.stack.font,
      region: { x: s.x + p.stack.dx, y: s.y + p.stack.dy, w: p.stack.w, h: p.stack.h },
      centerX: s.x + p.stack.centerDx,
      leadingChip: false,
    });
    const bx = s.x + (p.tableCenter.x - s.x) * p.bet.towardCenter;
    const by = s.y + (p.tableCenter.y - s.y) * p.bet.towardCenter;
    out.push({
      id: `seat-${seat}-bet`,
      fields: [{ id: `seat-${seat}-bet`, kind: "bet" }],
      kind: "bet",
      font: p.bet.font,
      region: { x: bx + p.bet.dx, y: by + p.bet.dy, w: p.bet.w, h: p.bet.h },
      centerX: bx + p.bet.centerDx,
      leadingChip: p.bet.leadingChip,
    });
  });
  return out;
}

/** Same calibration as card recognition: scale from the frame width, title bar from the extra height. */
export function calibrateNumbers(p: NumberProfile, frame: RgbImage): Calibration {
  return calibrate({ ...(p as unknown as LayoutProfile), id: p.id }, frame);
}

/** Integer pixel bounds of a region (inclusive start, exclusive end), clipped to the frame. */
export function pixelBounds(c: Calibration, r: Rect): { x0: number; y0: number; x1: number; y1: number } {
  const px = toPixels(c, r);
  return {
    x0: Math.max(0, Math.round(px.x)),
    y0: Math.max(0, Math.round(px.y)),
    x1: Math.min(c.frameWidth, Math.round(px.x + px.w)),
    y1: Math.min(c.frameHeight, Math.round(px.y + px.h)),
  };
}

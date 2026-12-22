// Table layout calibration. A layout profile (JSON, layout-specific) gives card
// positions in window-content points; calibration maps them to the pixels of
// a particular recording (display scale and title bar vary).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { pixel, type Rect, type RgbImage } from "./image";

export type HoleSize = { w: number; h: number; gap: number; top: number };
export type LayoutProfile = {
  id: string;
  content: { width: number; height: number };
  titleBarMaxPoints: number;
  feltProbe: { x: number; y: number };
  /** Region of a card (fractions of its width and height) holding the rank and small suit. */
  cardIndex: Rect;
  board: Rect[];
  seats: { x: number; y: number }[];
  holeCards: { small: HoleSize; large: HoleSize };
  /** Hole cards are partly hidden by the seat box: share of the card height that is visible. */
  holeVisibleFraction: number;
  /** Area (relative to a seat position) covered only by large hole cards. */
  largeProbe: { dx: number; dy: number; w: number; h: number };
};

export type Calibration = { scale: number; offsetX: number; offsetY: number; frameWidth: number; frameHeight: number };

export type SlotKind = "board" | "hole";
export type Slot = { id: string; kind: SlotKind; seat: number | null; index: number };

/** Folder of the bundled layout profiles (only valid when running from source). */
export function profileDir(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", "profiles");
}

export function loadProfile(idOrPath = "sim-table-v1"): LayoutProfile {
  const path = idOrPath.endsWith(".json") ? idOrPath : join(profileDir(), `${idOrPath}.json`);
  return JSON.parse(readFileSync(path, "utf8")) as LayoutProfile;
}

/**
 * Finds how the window content sits in the frame: the frame is the captured
 * window, so the scale comes from the width and the title bar from the extra
 * height. The result is checked against the felt colour.
 */
export function calibrate(profile: LayoutProfile, frame: RgbImage): Calibration {
  const scale = frame.width / profile.content.width;
  const offsetY = frame.height - profile.content.height * scale;
  if (offsetY < -1 || offsetY > profile.titleBarMaxPoints * scale)
    throw new Error(`Frame ${frame.width}x${frame.height} does not match layout ${profile.id}`);
  const c = { scale, offsetX: 0, offsetY: Math.max(0, Math.round(offsetY)), frameWidth: frame.width, frameHeight: frame.height };
  const p = toPixels(c, { x: profile.feltProbe.x, y: profile.feltProbe.y, w: 0, h: 0 });
  const [r, g, b] = pixel(frame, Math.round(p.x), Math.round(p.y));
  if (!(g > r + 25 && g > b)) throw new Error(`Felt not found at the expected position (rgb ${r},${g},${b}); wrong window or layout`);
  return c;
}

export function toPixels(c: Calibration, r: Rect): Rect {
  return { x: c.offsetX + r.x * c.scale, y: c.offsetY + r.y * c.scale, w: r.w * c.scale, h: r.h * c.scale };
}

export function allSlots(profile: LayoutProfile): Slot[] {
  const out: Slot[] = profile.board.map((_, i) => ({ id: `board-${i}`, kind: "board" as const, seat: null, index: i }));
  profile.seats.forEach((_, seat) => {
    for (const i of [0, 1]) out.push({ id: `seat-${seat}-card-${i}`, kind: "hole", seat, index: i });
  });
  return out;
}

/** A hole-card rectangle in content points, for the small or large card size. */
export function holeRect(profile: LayoutProfile, seat: number, index: number, size: "small" | "large"): Rect {
  const s = profile.holeCards[size];
  const pos = profile.seats[seat];
  if (!pos) throw new Error(`No seat ${seat} in layout`);
  const total = 2 * s.w + s.gap;
  return { x: pos.x - total / 2 + index * (s.w + s.gap), y: pos.y + s.top, w: s.w, h: s.h };
}

export function slotRect(profile: LayoutProfile, slot: Slot, size: "small" | "large"): Rect {
  if (slot.kind === "board") return profile.board[slot.index] as Rect;
  return holeRect(profile, slot.seat as number, slot.index, size);
}

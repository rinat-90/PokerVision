// Fixed table layout (CSS pixels of the 1280x800 page). Used by the renderer
// to draw and by the run builder to place occluders. Recognition code never
// uses this file: it has its own layout profile, measured from recordings.
export const CENTER = { x: 640, y: 372 } as const;
export const SEAT_POS = [
  { x: 640, y: 688 },
  { x: 205, y: 585 },
  { x: 205, y: 205 },
  { x: 640, y: 118 },
  { x: 1075, y: 205 },
  { x: 1075, y: 585 },
] as const;
export const DEALER_POS = [
  { x: 752, y: 600 },
  { x: 330, y: 560 },
  { x: 330, y: 268 },
  { x: 752, y: 205 },
  { x: 950, y: 268 },
  { x: 950, y: 560 },
] as const;

export const CARD = { sm: { w: 50, h: 70, gap: 4 }, lg: { w: 66, h: 92, gap: 6 }, board: { w: 66, h: 92, gap: 8 } } as const;
export const HERO_CARDS_TOP = 112;
export const OTHER_CARDS_TOP = 92;
export const BOARD_TOP = CENTER.y - 44;

export type Rect = { x: number; y: number; w: number; h: number };

/** Slot keys: "board-0".."board-4", "seat-<0..5>-card-<0|1>". */
export function slotRect(slot: string, heroSeat: number): Rect {
  const b = /^board-([0-4])$/.exec(slot);
  if (b) {
    const i = Number(b[1]);
    const total = 5 * CARD.board.w + 4 * CARD.board.gap;
    return { x: CENTER.x - total / 2 + i * (CARD.board.w + CARD.board.gap), y: BOARD_TOP, w: CARD.board.w, h: CARD.board.h };
  }
  const s = /^seat-([0-5])-card-([01])$/.exec(slot);
  if (!s) throw new Error(`Unknown slot ${slot}`);
  const seat = Number(s[1]);
  const i = Number(s[2]);
  const pos = SEAT_POS[seat] as { x: number; y: number };
  const size = seat === heroSeat ? CARD.lg : CARD.sm;
  const total = 2 * size.w + size.gap;
  return {
    x: pos.x - total / 2 + i * (size.w + size.gap),
    y: pos.y - (seat === heroSeat ? HERO_CARDS_TOP : OTHER_CARDS_TOP),
    w: size.w,
    h: size.h,
  };
}

/** An opaque box drawn over part of a card (dataset option --occlusions). */
export type Occlusion = Rect & {
  slot: string;
  /** true: the rank/suit index in the top-left corner is covered, so the card is unreadable. */
  coversIndex: boolean;
};

// Per-frame recognition: card regions -> slot state -> rank and suit -> confidence.
import { crop, type Rect, type RgbImage } from "./image";
import { extractIndex } from "./glyph";
import { allSlots, calibrate, toPixels, type Calibration, type LayoutProfile, type Slot } from "./layout";
import { cardLike, classifySlot, slotMetrics, type SlotMetrics, type SlotState } from "./slot";
import { bestMatch, RED_SUITS, SUITS, type RankLabel, type SuitLabel, type TemplateSet } from "./templates";

export type CardSize = "small" | "large";
export type SlotObservation = {
  slot: string;
  /** Pixel rectangle of the card region in the frame. */
  rect: Rect;
  size: CardSize;
  state: SlotState;
  /** Recognised card such as "Ah", or null: never filled in when uncertain. */
  card: string | null;
  rank: RankLabel | null;
  suit: SuitLabel | null;
  rankScore: number | null;
  rankMargin: number | null;
  suitScore: number | null;
  suitMargin: number | null;
  /** 0..1, the weaker of rank and suit evidence relative to their thresholds; null when no identity was attempted. */
  confidence: number | null;
  /** Why the identity is unknown (face-up or unclear slots only). */
  reason: string | null;
  /** Best guess kept for debugging only; never used as the answer. */
  candidate: string | null;
  metrics: SlotMetrics;
};

export type FrameRecognition = { calibration: Calibration; slots: SlotObservation[]; duplicates: string[] };

export function recognizeFrame(image: RgbImage, profile: LayoutProfile, templates: TemplateSet, calibration?: Calibration): FrameRecognition {
  const cal = calibration ?? calibrate(profile, image);
  const slots = allSlots(profile).map((s) => recognizeSlot(image, profile, templates, cal, s));
  // Duplicate detection: one deck, so a card seen in two slots is a contradiction.
  const seen = new Map<string, SlotObservation[]>();
  for (const o of slots) if (o.card) seen.set(o.card, [...(seen.get(o.card) ?? []), o]);
  const duplicates: string[] = [];
  for (const [card, obs] of seen)
    if (obs.length > 1) {
      duplicates.push(card);
      for (const o of obs) {
        o.candidate = o.card;
        o.card = null;
        o.reason = `duplicate: ${card} seen in ${obs.map((x) => x.slot).join(", ")}`;
      }
    }
  return { calibration: cal, slots, duplicates };
}

function holeSize(image: RgbImage, profile: LayoutProfile, cal: Calibration, seat: number): CardSize {
  const pos = profile.seats[seat] as { x: number; y: number };
  const p = profile.largeProbe;
  // Probe the strip only large cards cover, on both sides (one card may be covered).
  const left = cardLike(image, toPixels(cal, { x: pos.x + p.dx, y: pos.y + p.dy, w: p.w, h: p.h }));
  const right = cardLike(image, toPixels(cal, { x: pos.x - p.dx - p.w, y: pos.y + p.dy, w: p.w, h: p.h }));
  return Math.max(left, right) > 0.5 ? "large" : "small";
}

function recognizeSlot(image: RgbImage, profile: LayoutProfile, templates: TemplateSet, cal: Calibration, slot: Slot): SlotObservation {
  let size: CardSize = "large";
  let content: Rect;
  if (slot.kind === "board") content = profile.board[slot.index] as Rect;
  else {
    size = holeSize(image, profile, cal, slot.seat as number);
    const s = profile.holeCards[size];
    const pos = profile.seats[slot.seat as number] as { x: number; y: number };
    content = { x: pos.x - (2 * s.w + s.gap) / 2 + slot.index * (s.w + s.gap), y: pos.y + s.top, w: s.w, h: s.h };
  }
  return recognizeRegion(image, toPixels(cal, content), size, slot.kind, slot.id, profile, templates);
}

/** Recognises the card in one pixel rectangle (a card region found by the layout). */
export function recognizeRegion(
  image: RgbImage,
  rect: Rect,
  size: CardSize,
  kind: "board" | "hole",
  slotId: string,
  profile: LayoutProfile,
  templates: TemplateSet,
): SlotObservation {
  const visible = kind === "hole" ? { ...rect, h: rect.h * profile.holeVisibleFraction } : rect;
  const metrics = slotMetrics(image, visible);
  const state = classifySlot(metrics);
  const base: SlotObservation = {
    slot: slotId, rect, size, state, card: null, rank: null, suit: null,
    rankScore: null, rankMargin: null, suitScore: null, suitMargin: null,
    confidence: null, reason: null, candidate: null, metrics,
  };
  if (state === "unclear") return { ...base, reason: "card region unclear (covered, in transition or unknown content)" };
  if (state !== "faceUp") return base;

  const ix = profile.cardIndex;
  const indexRect = { x: rect.x + rect.w * ix.x, y: rect.y + rect.h * ix.y, w: rect.w * ix.w, h: rect.h * ix.h };
  const g = extractIndex(image, indexRect);
  if (!g.ok) return { ...base, reason: g.reason };
  const rank = bestMatch(g.rank, templates.rank);
  const suit = bestMatch(g.suit, templates.suit, g.colour === "red" ? RED_SUITS : SUITS.filter((s) => !RED_SUITS.includes(s)));
  if (!rank || !suit) return { ...base, reason: "no templates" };
  const t = templates.thresholds;
  const conf = Math.max(
    0,
    Math.min(
      1,
      Math.min(rank.score / Math.max(t.rank.minScore, 1e-6), rank.margin / Math.max(t.rank.minMargin, 1e-6), suit.score / Math.max(t.suit.minScore, 1e-6), suit.margin / Math.max(t.suit.minMargin, 1e-6)) / 2,
    ),
  );
  const out: SlotObservation = {
    ...base,
    rankScore: rank.score, rankMargin: rank.margin, suitScore: suit.score, suitMargin: suit.margin,
    candidate: `${rank.label}${suit.label}`, confidence: conf,
  };
  const problems: string[] = [];
  if (rank.score < t.rank.minScore) problems.push(`rank score ${rank.score.toFixed(3)} < ${t.rank.minScore}`);
  if (rank.margin < t.rank.minMargin) problems.push(`rank ${rank.label} vs ${rank.runnerUp} margin ${rank.margin.toFixed(3)} < ${t.rank.minMargin}`);
  if (suit.score < t.suit.minScore) problems.push(`suit score ${suit.score.toFixed(3)} < ${t.suit.minScore}`);
  if (suit.margin < t.suit.minMargin) problems.push(`suit ${suit.label} vs ${suit.runnerUp} margin ${suit.margin.toFixed(3)} < ${t.suit.minMargin}`);
  if (problems.length) return { ...out, reason: problems.join("; ") };
  return { ...out, card: `${rank.label}${suit.label}`, rank: rank.label, suit: suit.label };
}

/** Raw glyph extraction for template building (evaluation tools label the result). */
export function glyphsForSlot(image: RgbImage, profile: LayoutProfile, cal: Calibration, slotId: string) {
  const slot = allSlots(profile).find((s) => s.id === slotId);
  if (!slot) throw new Error(`Unknown slot ${slotId}`);
  const obs = recognizeSlot(image, profile, EMPTY_TEMPLATES, cal, slot);
  if (obs.state !== "faceUp") return { obs, glyphs: null };
  const ix = profile.cardIndex;
  const r = obs.rect;
  return { obs, glyphs: extractIndex(image, { x: r.x + r.w * ix.x, y: r.y + r.h * ix.y, w: r.w * ix.w, h: r.h * ix.h }) };
}

const EMPTY_TEMPLATES: TemplateSet = {
  profile: "", createdAt: "", source: "", rank: [], suit: [],
  thresholds: { rank: { minScore: 1, minMargin: 1 }, suit: { minScore: 1, minMargin: 1 } },
};

export { crop };

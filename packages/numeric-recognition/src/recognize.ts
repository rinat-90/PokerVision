// Reads every amount field of one frame. Pixels in, structured observations
// out; an amount is either read exactly or reported unknown with a reason.
import type { Calibration, RgbImage } from "@poker-vision/card-recognition";
import { parseAmount, type Amount } from "./parse";
import { lineRegions, pixelBounds, type FieldKind, type LineRegion, type NumberProfile } from "./profile";
import { glyphBoxes, glyphFeature, inkLine, MIN_CONTRAST, nonUniformShare, splitRun, words, type GlyphBox, type InkLine, type Word } from "./segment";
import { DEFAULT_THRESHOLDS, matchGlyph, type GlyphLabel, type NumberTemplateSet } from "./templates";

/** Above this share of pixels unlike the line's background, a line without text is "obstructed", not empty (measured on the template split: empty lines <= 0.11 with the dealer button, fully covered ones >= 0.10). */
export const MAX_EMPTY_NON_UNIFORM = 0.05;

export type UnknownReason =
  | "obstructed" // no text, but something other than plain background covers the line
  | "clipped" // text runs off the region: something wide or misplaced
  | "offCenter" // text not centred where the layout centres it: part of it is covered or missing
  | "unclearGlyph" // a character does not match any template well enough
  | "notAnAmount" // most characters are not digits or separators (e.g. "All-in")
  | "invalidFormat" // characters read, but not a well-formed amount ("1,23", "$1.2")
  | "tooLarge"
  | "missingLabel" // pot line without the "...:" label before the amount
  | "extraText"; // more text than one amount where only one belongs

export type GlyphReading = { label: GlyphLabel; score: number; margin: number; runnerUp: GlyphLabel | null };
export type FieldObservation = {
  field: string;
  kind: FieldKind;
  line: string;
  /** Region read, in frame pixels [x, y, w, h]. */
  rect: [number, number, number, number];
  /** Ink bounds of the amount, frame pixels. */
  textBox: [number, number, number, number] | null;
  state: "read" | "unknown" | "empty";
  amount: Amount | null;
  /** Characters as read ("?" where none is accepted); diagnostic only. */
  text: string | null;
  reason: UnknownReason | null;
  glyphs: GlyphReading[];
  minScore: number | null;
  minMargin: number | null;
  /** Text centre minus layout centre, content points. */
  centerOffset: number | null;
  /** 0..1, relative to the calibrated thresholds; null unless read. */
  confidence: number | null;
  /** Time spent reading the line this field is on, ms (shared by fields of one line). */
  lineMs: number;
};

type Ctx = { line: InkLine; region: LineRegion; set: NumberTemplateSet; cal: Calibration; formats: NumberProfile["formats"] };

const clamp01 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v);

export function recognizeNumbers(image: RgbImage, profile: NumberProfile, set: NumberTemplateSet, cal: Calibration): FieldObservation[] {
  return lineRegions(profile).flatMap((region) => {
    const t0 = performance.now();
    const obs = readLine(image, region, profile, set, cal);
    const ms = performance.now() - t0;
    return obs.map((o) => ({ ...o, lineMs: ms }));
  });
}

function readLine(image: RgbImage, region: LineRegion, profile: NumberProfile, set: NumberTemplateSet, cal: Calibration): FieldObservation[] {
  const b = pixelBounds(cal, region.region);
  const rect: [number, number, number, number] = [b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0];
  const base = (field: { id: string; kind: FieldKind }): FieldObservation => ({
    field: field.id, kind: field.kind, line: region.id, rect, textBox: null, state: "empty", amount: null, text: null, reason: null,
    glyphs: [], minScore: null, minMargin: null, centerOffset: null, confidence: null, lineMs: 0,
  });
  // "Empty" only when the line shows plain background: no text over something drawn on top could hide an amount.
  const empty = () =>
    nonUniformShare(image, b) > MAX_EMPTY_NON_UNIFORM ? region.fields.map((f) => ({ ...base(f), state: "unknown" as const, reason: "obstructed" as const })) : region.fields.map(base);
  const line = inkLine(image, b, region.leadingChip, cal.scale);
  if (!line || line.contrast < MIN_CONTRAST) return empty();
  const ctx: Ctx = { line, region, set, cal, formats: profile.formats };
  const allRuns = glyphBoxes(line);
  if (allRuns.length === 0) return empty();
  // The pot line's region is wide enough for several side pots; only the text cluster at its centre belongs to it.
  const runs = lineRuns(line, region, cal, allRuns);
  const single = region.kind === "stack" || region.kind === "bet";
  const groups = words(runs, line.height, single ? (set.thresholds.amountGap ?? DEFAULT_THRESHOLDS.amountGap) : set.thresholds.groupGap);
  if (region.kind === "bet") dropTrailingObject(ctx, groups[0] as Word);
  const unknownAll = (reason: UnknownReason, diag: GlyphBox[] | null, offset: number | null = null) =>
    region.fields.map((f, i) => ({ ...base(f), ...(i === 0 && diag ? describe(ctx, diag) : {}), centerOffset: offset, state: "unknown" as const, reason }));

  // Text touching the region's edge is cut off: never read a truncated amount.
  // For a bet only the amount group counts: the dealer button may sit further right.
  const checked = region.kind === "bet" ? (groups[0] as Word).glyphs : runs;
  if (checked.some((g) => g.x0 <= line.textStart || g.x1 >= line.width - 1)) return unknownAll("clipped", null);

  if (region.kind === "stack" || region.kind === "bet") {
    const f = region.fields[0] as { id: string; kind: FieldKind };
    // A bet is the first group after the chip; anything further right (the dealer button) is not part of it.
    const group = groups[0] as Word;
    if (region.kind === "stack" && groups.length > 1) return unknownAll("extraText", runs);
    const offset = centerOffset(ctx, group.x0, group.x1);
    if (Math.abs(offset) > set.thresholds.maxCenterOffset) return unknownAll("offCenter", group.glyphs, offset);
    return [readAmount(ctx, base(f), group.glyphs, offset)];
  }

  // Pot lines are centred as a whole ("Total pot: 1,234"; "Main pot: X   Side pot 1: Y").
  const offset = centerOffset(ctx, (runs[0] as GlyphBox).x0, (runs.at(-1) as GlyphBox).x1);
  if (Math.abs(offset) > set.thresholds.maxCenterOffset) return unknownAll("offCenter", null, offset);
  // In each group the amount follows the label's colon.
  const amounts: (GlyphBox[] | null)[] = groups.map((g) => {
    for (let k = g.glyphs.length - 1; k >= 0; k--) if (isColon(ctx, g.glyphs[k] as GlyphBox)) return g.glyphs.slice(k + 1);
    return null;
  });
  if (region.kind === "totalLine") {
    const f = region.fields[0] as { id: string; kind: FieldKind };
    const a = groups.length === 1 ? amounts[0] : null;
    if (!a || a.length === 0) return unknownAll("missingLabel", runs, offset);
    return [readAmount(ctx, base(f), a, offset)];
  }
  if (amounts.some((a) => a === null || a.length === 0)) return unknownAll("missingLabel", runs, offset);
  return region.fields.map((f, i) => {
    const a = amounts[i];
    return a ? readAmount(ctx, base(f), a, offset) : base(f);
  });
}

/**
 * The dealer button can sit just right of a bet. Its visible part is a tall, wide
 * blob, set apart by a gap, that looks like no character at all; it is
 * removed from the bet group. The rest must still pass the centring check,
 * so a cut-off amount is never read because of this.
 */
function dropTrailingObject(ctx: Ctx, group: Word): void {
  const g = group.glyphs;
  if (g.length < 2) return;
  const last = g.at(-1) as GlyphBox;
  const prev = g.at(-2) as GlyphBox;
  const h = ctx.line.height;
  if (last.x0 - prev.x1 - 1 < 0.1 * h || last.y1 - last.y0 + 1 < 0.8 * h || last.x1 - last.x0 + 1 < 0.9 * h) return;
  if (readGlyph(ctx, last).score >= 0.3) return;
  g.pop();
  group.x1 = prev.x1;
}

/** The glyph runs that belong to a line: for the wide pot line, only the cluster at its centre. */
export function lineRuns(line: InkLine, region: LineRegion, cal: Calibration, runs: GlyphBox[] = glyphBoxes(line)): GlyphBox[] {
  if (region.kind !== "potLine" || runs.length === 0) return runs;
  return centralCluster({ line, region, cal } as Ctx, runs);
}

/** Runs joined by gaps under 2 line heights, taking the cluster nearest the layout centre. */
export const POT_CLUSTER_GAP = 2;
function centralCluster(ctx: Ctx, runs: GlyphBox[]): GlyphBox[] {
  const clusters: GlyphBox[][] = [];
  for (const r of runs) {
    const last = clusters.at(-1);
    const prev = last?.at(-1);
    if (last && prev && r.x0 - prev.x1 - 1 < POT_CLUSTER_GAP * ctx.line.height) last.push(r);
    else clusters.push([r]);
  }
  const dist = (c: GlyphBox[]) => Math.abs(centerOffset(ctx, (c[0] as GlyphBox).x0, (c.at(-1) as GlyphBox).x1));
  return clusters.reduce((a, b) => (dist(b) < dist(a) ? b : a));
}

function centerOffset(ctx: Ctx, x0: number, x1: number): number {
  const centerPx = ctx.line.x0 + (x0 + x1 + 1) / 2;
  return (centerPx - ctx.cal.offsetX) / ctx.cal.scale - ctx.region.centerX;
}

function readGlyph(ctx: Ctx, g: GlyphBox): GlyphReading {
  const m = matchGlyph(glyphFeature(ctx.line, g), ctx.set, ctx.region.font);
  return m ? { label: m.label, score: m.score, margin: m.margin, runnerUp: m.runnerUp } : { label: "?" as GlyphLabel, score: -1, margin: 0, runnerUp: null };
}

const accepted = (ctx: Ctx, g: GlyphReading) => g.score >= ctx.set.thresholds.minScore && g.margin >= ctx.set.thresholds.minMargin;

function isColon(ctx: Ctx, g: GlyphBox): boolean {
  if (g.x1 - g.x0 + 1 > 0.25 * ctx.line.height) return false;
  const r = readGlyph(ctx, g);
  return r.label === ":" && accepted(ctx, r);
}

/** Characters of some glyph runs: touching characters are split where the pieces match templates best. */
function characters(ctx: Ctx, runs: GlyphBox[]): { boxes: GlyphBox[]; glyphs: GlyphReading[] } {
  const boxes = runs.flatMap((r) => splitRun(ctx.line, r, (b) => readGlyph(ctx, b).score));
  return { boxes, glyphs: boxes.map((b) => readGlyph(ctx, b)) };
}

/** Diagnostic fields for some text, whatever the outcome. */
function describe(ctx: Ctx, runs: GlyphBox[]): Partial<FieldObservation> {
  if (runs.length === 0) return {};
  const { glyphs } = characters(ctx, runs);
  const top = Math.min(...runs.map((g) => g.y0));
  const bottom = Math.max(...runs.map((g) => g.y1));
  const x0 = (runs[0] as GlyphBox).x0;
  const x1 = (runs.at(-1) as GlyphBox).x1;
  return {
    textBox: [ctx.line.x0 + x0, ctx.line.y0 + top, x1 - x0 + 1, bottom - top + 1],
    glyphs,
    text: glyphs.map((g) => (accepted(ctx, g) ? g.label : "?")).join(""),
    minScore: glyphs.length ? Math.min(...glyphs.map((g) => g.score)) : null,
    minMargin: glyphs.length ? Math.min(...glyphs.map((g) => g.margin)) : null,
  };
}

function readAmount(ctx: Ctx, base: FieldObservation, runs: GlyphBox[], offset: number): FieldObservation {
  const d = describe(ctx, runs);
  const glyphs = d.glyphs as GlyphReading[];
  const obs: FieldObservation = { ...base, ...d, centerOffset: offset, state: "unknown" };
  const bad = glyphs.filter((g) => !accepted(ctx, g)).length;
  if (bad > 0) return { ...obs, reason: bad * 2 >= glyphs.length ? "notAnAmount" : "unclearGlyph" };
  const parsed = parseAmount(d.text as string, ctx.formats);
  if (!parsed.ok) return { ...obs, reason: parsed.reason };
  const t = ctx.set.thresholds;
  const confidence = clamp01(
    Math.min(
      ((obs.minScore as number) - t.minScore) / (1 - t.minScore),
      ((obs.minMargin as number) - t.minMargin) / Math.max(0.05, 0.6 - t.minMargin),
      1 - Math.abs(offset) / t.maxCenterOffset,
    ),
  );
  return { ...obs, state: "read", amount: parsed.amount, reason: null, confidence };
}

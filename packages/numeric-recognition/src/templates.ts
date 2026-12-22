// Digit and separator templates, built from the template split of a dataset
// (see packages/sim-evaluation/src/build-number-templates.ts), and matching.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ncc } from "@poker-vision/card-recognition";
import type { FontClass } from "./profile";

/** Characters an amount can contain, plus ":" which ends a label ("Pot:"). */
export const GLYPHS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", ",", ".", "$", ":"] as const;
export type GlyphLabel = (typeof GLYPHS)[number];

export type GlyphExemplar = { font: FontClass; label: GlyphLabel; aspect: number; ink: number[]; samples: number; /** Pixels per content point of the recordings it was built from. */ scale: number; /** Blur level (CSS px) of its samples, real or synthetic. */ blur?: number };
export type NumberThresholds = {
  /** A glyph is accepted from this similarity... */
  minScore: number;
  /** ...and when it beats every other label by this much. */
  minMargin: number;
  /** Largest offset (content points) between the text's centre and where the layout centres it. */
  maxCenterOffset: number;
  /** A gap wider than this share of the line height separates text groups ("Main pot: X" | "Side pot 1: Y"). */
  groupGap: number;
  /** Same for a single-amount line (stack, bet): the widest gap inside an amount (around a tabular "1") is about 0.33 of the line height. */
  amountGap: number;
};
export type NumberTemplateSet = {
  profile: string;
  source: string;
  createdAt: string;
  exemplars: GlyphExemplar[];
  thresholds: NumberThresholds;
};
export type GlyphMatch = { label: GlyphLabel; score: number; runnerUp: GlyphLabel | null; margin: number };

export const DEFAULT_THRESHOLDS: NumberThresholds = { minScore: 0.85, minMargin: 0.1, maxCenterOffset: 3, groupGap: 0.6, amountGap: 0.45 };

export function templateDir(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", "templates");
}

export function loadNumberTemplates(idOrPath = "sim-table-v1-numbers"): NumberTemplateSet {
  const path = idOrPath.endsWith(".json") ? idOrPath : join(templateDir(), `${idOrPath}.json`);
  return JSON.parse(readFileSync(path, "utf8")) as NumberTemplateSet;
}

export function saveNumberTemplates(set: NumberTemplateSet, path: string): void {
  writeFileSync(path, `${JSON.stringify(set)}\n`);
}

/** Similarity of a glyph to an exemplar: correlation of the ink maps minus a penalty for a different width ratio. */
export function glyphSimilarity(g: { ink: Float32Array; aspect: number }, e: { ink: ArrayLike<number>; aspect: number }): number {
  return ncc(g.ink, Float32Array.from(e.ink)) - 0.5 * Math.abs(Math.log(g.aspect / e.aspect));
}

function standardize(v: ArrayLike<number>): Float32Array {
  const n = v.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += (v[i] as number) / n;
  const out = new Float32Array(n);
  let norm = 0;
  for (let i = 0; i < n; i++) {
    const d = (v[i] as number) - mean;
    out[i] = d;
    norm += d * d;
  }
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < n; i++) out[i] = (out[i] as number) / norm;
  return out;
}

/**
 * Where a glyph lies between the best exemplars of two labels, measured only
 * along the pixels in which those two exemplars differ: +1 at the first
 * exemplar, -1 at the second, 0 halfway. Look-alike digits (6/8, 5/$) share
 * most of their ink, so their overall similarity barely differs; this does.
 */
export function pairwisePosition(g: { ink: Float32Array }, a: { ink: ArrayLike<number> }, b: { ink: ArrayLike<number> }): number {
  const G = standardize(g.ink);
  const A = standardize(a.ink);
  const B = standardize(b.ink);
  let num = 0;
  let den = 0;
  for (let i = 0; i < G.length; i++) {
    const d = (A[i] as number) - (B[i] as number);
    num += ((G[i] as number) - ((A[i] as number) + (B[i] as number)) / 2) * d;
    den += d * d;
  }
  return den > 0 ? (2 * num) / den : 0;
}

/**
 * Best label for a glyph among the exemplars of one font. The two most
 * similar labels are then decided by their pairwise position; the margin is
 * how far the glyph sits toward the chosen one (0 = halfway, 1 = on it).
 */
export function matchGlyph(g: { ink: Float32Array; aspect: number }, set: NumberTemplateSet, font: FontClass): GlyphMatch | null {
  const best = new Map<GlyphLabel, { score: number; e: GlyphExemplar }>();
  for (const e of set.exemplars) {
    if (e.font !== font) continue;
    const s = glyphSimilarity(g, e);
    if (s > (best.get(e.label)?.score ?? Number.NEGATIVE_INFINITY)) best.set(e.label, { score: s, e });
  }
  const ranked = [...best.entries()].sort((a, b) => b[1].score - a[1].score);
  const first = ranked[0];
  if (!first) return null;
  const second = ranked[1];
  if (!second) return { label: first[0], score: first[1].score, runnerUp: null, margin: 1 };
  const p = pairwisePosition(g, first[1].e, second[1].e);
  const [win, lose] = p >= 0 ? [first, second] : [second, first];
  return { label: win[0], score: win[1].score, runnerUp: lose[0], margin: Math.min(1, Math.abs(p)) };
}

// Template matching for rank and suit glyphs. Templates are labelled glyph ink
// maps (built by the evaluation tools from template-split recordings only);
// thresholds are set on the calibration split only.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ncc, type Glyph } from "./glyph";

export const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"] as const;
export const SUITS = ["c", "d", "h", "s"] as const;
export type RankLabel = (typeof RANKS)[number];
export type SuitLabel = (typeof SUITS)[number];
export const RED_SUITS: readonly SuitLabel[] = ["d", "h"];

export type Exemplar<L extends string> = { label: L; aspect: number; ink: number[]; samples: number };
export type Thresholds = { minScore: number; minMargin: number };
export type TemplateSet = {
  profile: string;
  createdAt: string;
  source: string;
  rank: Exemplar<RankLabel>[];
  suit: Exemplar<SuitLabel>[];
  thresholds: { rank: Thresholds; suit: Thresholds };
};

export type Match<L extends string> = { label: L; score: number; runnerUp: L | null; margin: number };

/** Folder of the template sets (only valid when running from source). */
export function templateDir(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", "templates");
}

export function loadTemplates(idOrPath = "sim-table-v1"): TemplateSet {
  const path = idOrPath.endsWith(".json") ? idOrPath : join(templateDir(), `${idOrPath}.json`);
  return JSON.parse(readFileSync(path, "utf8")) as TemplateSet;
}

export function saveTemplates(set: TemplateSet, path: string): void {
  writeFileSync(path, `${JSON.stringify(set)}\n`);
}

/** Similarity of a glyph to an exemplar: correlation minus a penalty for a different shape ratio. */
export function similarity(g: Glyph, e: { aspect: number; ink: ArrayLike<number> }): number {
  return ncc(g.ink, Float32Array.from(e.ink)) - 0.5 * Math.abs(Math.log(g.aspect / e.aspect));
}

/** Best label and the margin to the best different label. */
export function bestMatch<L extends string>(g: Glyph, exemplars: Exemplar<L>[], allowed?: readonly L[]): Match<L> | null {
  const best = new Map<L, number>();
  for (const e of exemplars) {
    if (allowed && !allowed.includes(e.label)) continue;
    const s = similarity(g, e);
    if (s > (best.get(e.label) ?? Number.NEGATIVE_INFINITY)) best.set(e.label, s);
  }
  const ranked = [...best.entries()].sort((a, b) => b[1] - a[1]);
  const first = ranked[0];
  if (!first) return null;
  const second = ranked[1];
  return { label: first[0], score: first[1], runnerUp: second ? second[0] : null, margin: second ? first[1] - second[1] : first[1] };
}

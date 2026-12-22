// The exact text a line region shows, from ground truth. Evaluation only
// (template building and threshold calibration need labelled characters).
import type { LineRegion } from "@poker-vision/numeric-recognition";
import type { TruthField } from "./number-truth";

/**
 * Characters of a line without spaces, or null when the line cannot serve as
 * a labelled sample (covered, occluder nearby, nothing drawn, non-numeric).
 */
export function expectedLineChars(region: LineRegion, fields: Map<string, TruthField>): string | null {
  const present = region.fields.map((f) => fields.get(f.id)).filter((f): f is TruthField => f !== undefined);
  if (present.length === 0) return null;
  if (present.some((f) => f.occlusion || f.covered || f.amount === null)) return null;
  let text: string;
  if (region.kind === "stack" || region.kind === "bet") text = (present[0] as TruthField).text;
  else if (region.kind === "totalLine") text = `Total pot: ${(present[0] as TruthField).text}`;
  else {
    const sides = present.length - 1;
    text = present.map((f, i) => `${i === 0 ? (sides > 0 ? "Main pot" : "Pot") : `Side pot ${i}`}: ${f.text}`).join("   ");
  }
  return text.replace(/\s+/g, "");
}

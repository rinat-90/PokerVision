import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { ncc } from "./glyph";
import { maxAbsDiff, thumbnail, type RgbImage } from "./image";
import { calibrate, loadProfile } from "./layout";
import { recognizeRegion, type CardSize } from "./recognize";
import { loadTemplates, RANKS, SUITS } from "./templates";

const profile = loadProfile();
const templates = loadTemplates();
const dir = join(import.meta.dirname, "..", "fixtures");
type Fixture = {
  width: number; height: number; rect: { x: number; y: number; w: number; h: number }; size: CardSize; kind: "board" | "hole";
  expected: { card: string | null; faceDown: boolean; empty: boolean }; source: string;
};
const fixtures = readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => {
    const meta = JSON.parse(readFileSync(join(dir, f), "utf8")) as Fixture;
    const image: RgbImage = { width: meta.width, height: meta.height, data: new Uint8Array(gunzipSync(readFileSync(join(dir, f.replace(".json", ".rgb.gz"))))) };
    return { name: f.replace(".json", ""), meta, image };
  });

describe("recognition on real recorded card regions", () => {
  it("has fixtures for every case", () => {
    const names = fixtures.map((f) => f.name.split("-")[0]);
    for (const k of ["readableLarge", "readableTen", "readableSmall", "faceDown", "empty", "masked", "partly", "fading"]) expect(names).toContain(k);
  });
  for (const { name, meta, image } of fixtures)
    it(`${name} (${meta.source})`, () => {
      const o = recognizeRegion(image, meta.rect, meta.size, meta.kind, name, profile, templates);
      expect(o.card).toBe(meta.expected.card);
      if (meta.expected.faceDown) expect(o.state).toBe("faceDown");
      if (meta.expected.empty) expect(o.state).toBe("empty");
      if (meta.expected.card === null) expect(o.card).toBeNull();
      else expect(o.confidence ?? 0).toBeGreaterThan(0.5);
    });

  it("declines a card whose index is blanked out", () => {
    const f = fixtures.find((x) => x.name.startsWith("readableLarge")) as (typeof fixtures)[number];
    const img = { ...f.image, data: f.image.data.slice() };
    const r = f.meta.rect;
    // Paint the rank glyph area paper-white: the card is then unreadable, not guessed.
    for (let y = Math.round(r.y + r.h * 0.04); y < r.y + r.h * 0.33; y++)
      for (let x = Math.round(r.x + r.w * 0.08); x < r.x + r.w * 0.6; x++) img.data.fill(255, (y * img.width + x) * 3, (y * img.width + x) * 3 + 3);
    expect(recognizeRegion(img, r, f.meta.size, f.meta.kind, "x", profile, templates).card).toBeNull();
  });
});

describe("templates", () => {
  it("cover all 13 ranks and 4 suits", () => {
    expect(new Set(templates.rank.map((e) => e.label))).toEqual(new Set(RANKS));
    expect(new Set(templates.suit.map((e) => e.label))).toEqual(new Set(SUITS));
  });
  it("have thresholds set by calibration", () => {
    expect(templates.thresholds.rank.minScore).toBeGreaterThan(0.5);
    expect(templates.thresholds.suit.minMargin).toBeGreaterThan(0);
  });
});

describe("image helpers", () => {
  it("ncc is 1 for identical maps and lower for different ones", () => {
    const a = Float32Array.from([0, 1, 0, 1, 1, 0]);
    expect(ncc(a, a)).toBeCloseTo(1);
    expect(ncc(a, Float32Array.from([1, 0, 1, 0, 0, 1]))).toBeCloseTo(-1);
  });
  it("thumbnail difference detects a small local change", () => {
    const w = 320;
    const h = 200;
    const a: RgbImage = { width: w, height: h, data: new Uint8Array(w * h * 3).fill(40) };
    const b: RgbImage = { width: w, height: h, data: a.data.slice() };
    for (let y = 10; y < 20; y++) b.data.fill(250, (y * w + 10) * 3, (y * w + 18) * 3);
    expect(maxAbsDiff(thumbnail(a, 160, 100), thumbnail(a, 160, 100))).toBe(0);
    expect(maxAbsDiff(thumbnail(a, 160, 100), thumbnail(b, 160, 100))).toBeGreaterThan(3);
  });
  it("calibration rejects a frame that is not the table", () => {
    const img: RgbImage = { width: 2560, height: 1664, data: new Uint8Array(2560 * 1664 * 3) };
    expect(() => calibrate(profile, img)).toThrow(/Felt not found/);
  });
});

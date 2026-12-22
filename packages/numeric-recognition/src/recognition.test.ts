import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { RgbImage } from "@poker-vision/card-recognition";
import { calibrateNumbers, lineRegions, loadNumberProfile, pixelBounds } from "./profile";
import { recognizeNumbers } from "./recognize";
import { loadNumberTemplates } from "./templates";

const dir = join(import.meta.dirname, "../fixtures");
const profile = loadNumberProfile();
const set = loadNumberTemplates();
const allFields = lineRegions(profile).flatMap((r) => r.fields.map((f) => f.id));

describe.each(readdirSync(dir).filter((f) => f.endsWith(".json")))("real frame %s", (file) => {
  const meta = JSON.parse(readFileSync(join(dir, file), "utf8")) as { width: number; height: number; expected: Record<string, string> };
  const image: RgbImage = { width: meta.width, height: meta.height, data: new Uint8Array(gunzipSync(readFileSync(join(dir, file.replace(".json", ".rgb.gz"))))) };
  const obs = recognizeNumbers(image, profile, set, calibrateNumbers(profile, image));
  const byField = new Map(obs.map((o) => [o.field, o]));

  it("reports every field of the layout", () => {
    expect([...byField.keys()].sort()).toEqual([...allFields].sort());
  });

  it.each(allFields)("%s", (field) => {
    const want = meta.expected[field] ?? "empty";
    const o = byField.get(field);
    expect(o).toBeDefined();
    if (!o) return;
    if (want === "empty") expect(o.state).toBe("empty");
    else if (want === "unknown") {
      // Covered or not an amount: never a value, and a machine-readable reason.
      expect(o.state).toBe("unknown");
      expect(o.amount).toBeNull();
      expect(o.reason).not.toBeNull();
    } else {
      expect(o.state).toBe("read");
      expect(o.amount?.text).toBe(want);
      expect(o.confidence).toBeGreaterThan(0);
      expect(o.textBox).not.toBeNull();
    }
  });
});

describe("unknown is never zero", () => {
  const meta = JSON.parse(readFileSync(join(dir, "chips-zoom1-bets.json"), "utf8")) as { width: number; height: number };
  const load = (): RgbImage => ({ width: meta.width, height: meta.height, data: new Uint8Array(gunzipSync(readFileSync(join(dir, "chips-zoom1-bets.rgb.gz")))) });
  const cal = calibrateNumbers(profile, load());
  const region = lineRegions(profile).find((r) => r.id === "seat-0-stack");
  if (!region) throw new Error("no seat-0-stack region");
  const b = pixelBounds(cal, region.region);
  const paint = (img: RgbImage, x0: number, x1: number, rgb: [number, number, number]) => {
    for (let y = b.y0; y < b.y1; y++) for (let x = x0; x < x1; x++) img.data.set(rgb, (y * img.width + x) * 3);
  };
  const read = (img: RgbImage) => recognizeNumbers(img, profile, set, cal).find((o) => o.field === "seat-0-stack");
  const bg = (img: RgbImage): [number, number, number] => {
    const i = (b.y0 * img.width + b.x0) * 3;
    return [img.data[i] ?? 0, img.data[i + 1] ?? 0, img.data[i + 2] ?? 0];
  };

  it("a dark box with no ink over plain background is obstructed", () => {
    const img = load();
    const mid = Math.round((b.x0 + b.x1) / 2);
    const [r, g, bl] = bg(img);
    paint(img, b.x0, b.x1, [r, g, bl]);
    paint(img, mid - 60, mid + 60, [Math.max(0, r - 30), Math.max(0, g - 30), Math.max(0, bl - 30)]);
    expect(read(img)).toMatchObject({ state: "unknown", amount: null, reason: "obstructed" });
  });

  it("a line of plain background is empty, with no amount", () => {
    const img = load();
    paint(img, b.x0, b.x1, bg(img));
    expect(read(img)).toMatchObject({ state: "empty", amount: null });
  });

  it("a box drawn over the amount is unknown, not empty and not zero", () => {
    const img = load();
    const mid = Math.round((b.x0 + b.x1) / 2);
    paint(img, b.x0, b.x1, bg(img));
    paint(img, mid - 60, mid + 60, [70, 72, 80]);
    const o = read(img);
    expect(o).toMatchObject({ state: "unknown", amount: null });
    // Darker than the line's background it is "obstructed"; lighter, it is ink that is "notAnAmount".
    expect(["obstructed", "notAnAmount"]).toContain(o?.reason);
  });

  it("a partly covered amount is never read as a shorter one", () => {
    const img = load();
    const o = read(img);
    expect(o?.state).toBe("read");
    const box = o?.textBox as [number, number, number, number];
    // Cover the right 45% of the text: what is left could look like a valid smaller amount.
    paint(img, Math.round(box[0] + box[2] * 0.55), box[0] + box[2] + 4, [70, 72, 80]);
    const after = read(img);
    expect(after?.state).toBe("unknown");
    expect(after?.amount).toBeNull();
  });
});

// Cuts whole frames from the TEMPLATE split of numbers-v1 into test fixtures
// for packages/numeric-recognition (gzipped raw RGB + JSON with the expected
// reading per field, taken from the simulator's record). Never held-out data.
//   pnpm --filter @poker-vision/sim-evaluation exec tsx src/cut-number-fixtures.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { decodeFrame } from "@poker-vision/card-recognition";
import { DEFAULT_NUMBERS_DATASET, listSplit } from "./dataset";
import { NumberTimeline } from "./number-truth";

const out = join(import.meta.dirname, "../../numeric-recognition/fixtures");
mkdirSync(out, { recursive: true });
const items = listSplit(DEFAULT_NUMBERS_DATASET, "templates");
// [recording, wanted kinds of fields]: one steady frame per pick, chosen by a property it must show.
type Want = (fields: ReturnType<NumberTimeline["fieldsOf"]>) => boolean;
const picks: { name: string; seed: string; want: Want }[] = [
  { name: "chips-zoom1-bets", seed: "seed-501", want: (f) => [...f.values()].filter((x) => x.kind === "bet" && !x.occlusion).length >= 2 },
  { name: "cents-zoom1-sidepot", seed: "seed-502", want: (f) => f.has("pot-side-1") },
  { name: "chips-zoom09-blur", seed: "seed-503", want: (f) => [...f.values()].some((x) => x.kind === "bet") },
  { name: "cents-zoom11-covered", seed: "seed-506", want: (f) => [...f.values()].some((x) => x.covered && x.occlusion?.mode === "all") },
  { name: "chips-zoom11-partial", seed: "seed-505", want: (f) => [...f.values()].some((x) => x.covered && (x.occlusion?.mode === "left" || x.occlusion?.mode === "right")) },
  { name: "cents-zoom09-allin", seed: "seed-504", want: (f) => [...f.values()].some((x) => x.text === "All-in") },
];
for (const p of picks) {
  // The named recording first, then any other template recording that shows the property.
  for (const item of [...items.filter((i) => i.name === p.seed), ...items.filter((i) => i.name !== p.seed)]) {
  const t = NumberTimeline.load(item.runDir);
  const frames = (await import("node:fs")).readFileSync(item.recording.replace(/\.mov$/, ".frames.ndjson"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { frame: number; wallClockMs: number });
  let k = -1;
  let fr: { frame: number; wallClockMs: number } | undefined;
  for (let i = 4; i < t.run.states.length - 1 && !fr; i++) {
    if (!p.want(t.fieldsOf(i))) continue;
    const s = t.run.states[i] as { wallClockMs: number };
    const next = (t.run.states[i + 1] as { wallClockMs: number }).wallClockMs;
    fr = frames.find((f) => f.wallClockMs > s.wallClockMs + t.run.fadeMs + 100 && f.wallClockMs < next - 150);
    k = i;
  }
  if (!fr) continue;
  const f = await decodeFrame(item.recording, fr.frame);
  const expected = Object.fromEntries([...t.fieldsOf(k).entries()].map(([id, x]) => [id, x.covered ? "unknown" : x.amount === null ? (x.text === "All-in" ? "unknown" : "empty") : x.text]));
  writeFileSync(join(out, `${p.name}.rgb.gz`), gzipSync(f.image.data, { level: 9 }));
  writeFileSync(join(out, `${p.name}.json`), `${JSON.stringify({ width: f.image.width, height: f.image.height, source: `templates/${item.name} frame ${fr.frame}`, money: t.money, expected }, null, 2)}\n`);
  console.log(p.name, item.name, fr.frame, JSON.stringify(expected));
  break;
  }
}

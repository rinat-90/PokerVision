// pnpm recognize <recording.mov> [--out file] [--templates path]
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { outputPath, recognizeRecording } from "./pipeline";
import { loadTemplates } from "./templates";

const args = process.argv.slice(2);
const recording = args[0];
if (!recording) {
  console.error("usage: recognize <recording.mov> [--out file] [--templates path]");
  process.exit(2);
}
const opt = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const cwd = process.env.INIT_CWD ?? process.cwd();
const rec = resolve(cwd, recording);
const t = opt("--templates");
const out = await recognizeRecording(rec, {
  ...(t ? { templates: loadTemplates(resolve(cwd, t)) } : {}),
  onProgress: (d, n) => process.stderr.write(`\r${d}/${n} frames`),
});
const path = resolve(cwd, opt("--out") ?? outputPath(rec));
writeFileSync(path, `${JSON.stringify(out)}\n`);
const obs = out.states.flatMap((s) => s.slots);
console.log(`\n${out.frameCount} frames, ${out.states.length} visual states, ${out.performance.framesPerSecond.toFixed(1)} frames/s`);
console.log(`face-up regions ${obs.filter((o) => o.state === "faceUp").length}, identified ${obs.filter((o) => o.card).length}, events ${out.temporal.events.length}, contradictions ${out.temporal.contradictions.length}`);
console.log(`written ${path}`);

// pnpm numbers:recognize <recording.mov> [--out file.json] [--templates file.json] [--profile file.json]
import { writeFileSync } from "node:fs";
import { loadNumberProfile } from "./profile";
import { numbersOutputPath, recognizeNumbersRecording } from "./pipeline";
import { loadNumberTemplates } from "./templates";

const args = process.argv.slice(2);
const arg = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const recording = args.find((a) => !a.startsWith("--") && !Object.values({ o: arg("--out"), t: arg("--templates"), p: arg("--profile") }).includes(a));
if (!recording) {
  console.error("usage: numbers:recognize <recording.mov> [--out file.json] [--templates file.json] [--profile file.json]");
  process.exit(2);
}
const profile = loadNumberProfile(arg("--profile"));
const out = await recognizeNumbersRecording(recording, {
  profile,
  templates: loadNumberTemplates(arg("--templates")),
  onProgress: (d, t) => process.stderr.write(`\r${d}/${t} frames`),
});
const path = arg("--out") ?? numbersOutputPath(recording);
writeFileSync(path, `${JSON.stringify(out)}\n`);
const read = out.states.flatMap((s) => s.fields).filter((f) => f.state === "read").length;
const unknown = out.states.flatMap((s) => s.fields).filter((f) => f.state === "unknown").length;
console.error(`\n${out.states.length} visual states, ${read} amounts read, ${unknown} unknown, ${out.timeline.events.length} events, ${out.performance.framesPerSecond.toFixed(1)} frames/s`);
console.log(path);

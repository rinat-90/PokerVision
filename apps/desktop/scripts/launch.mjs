// Launches the built app with Electron.
//
// On macOS the app is started through LaunchServices (`open`), so macOS treats
// Electron itself (not the terminal or IDE that ran this script) as the app
// asking for Screen Recording permission. Logs go to dist/logs.
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const electronBinary = require("electron"); // path to the Electron executable

if (process.platform !== "darwin") {
  console.error("PokerVision desktop capture currently supports macOS only.");
  process.exit(1);
}

// `node scripts/launch.mjs verify` runs the real-capture verification app instead.
const verify = process.argv[2] === "verify";
const target = verify ? resolve(appDir, "dist/verify") : appDir;
const bundle = resolve(electronBinary, "../../..");
const logs = resolve(appDir, "dist/logs");
mkdirSync(logs, { recursive: true });

const log = `${logs}/${verify ? "verify" : "main"}.log`;
console.log(`Launching ${verify ? "capture verification" : "PokerVision"} (${bundle})`);
console.log(`Logs: ${log}`);
// `node scripts/launch.mjs review <recording> [frame] [slot]` opens a recording in the Review tab.
const reviewArgs = [];
if (process.argv[2] === "review" && process.argv[3]) {
  reviewArgs.push(`--review=${resolve(process.env.INIT_CWD ?? process.cwd(), process.argv[3])}`);
  const rest = process.argv.slice(4).filter((a) => a !== "--recognize");
  if (rest[0]) reviewArgs.push(`--frame=${rest[0]}`);
  if (rest[1]) reviewArgs.push(`--slot=${rest[1]}`);
  if (process.argv.includes("--recognize")) reviewArgs.push("--recognize");
}
const result = spawnSync(
  "open",
  ["-n", "-W", "--stdout", log, "--stderr", log, bundle, "--args", target, ...(verify ? process.argv.slice(3) : reviewArgs)],
  { stdio: "inherit" },
);
if (verify) {
  const { readFileSync } = await import("node:fs");
  const report = JSON.parse(readFileSync(resolve(appDir, "dist/verify/report.json"), "utf8"));
  const line = (r) =>
    r &&
    `${r.framesWritten ?? "?"} frames written, ${r.probe?.decodedFrames ?? "?"} decoded, ${(r.durationSec ?? r.probe?.durationSec ?? 0).toFixed?.(2)} s, ` +
      `timestamps ${r.timestamps?.ok ? "ok" : "NOT ok"}${r.error ? `, error: ${r.error}` : ""}${r.probe?.error ? `, probe: ${r.probe.error}` : ""}`;
  console.log(`mode: ${report.mode}  ok: ${report.ok}${report.error ? ` (${report.error})` : ""}`);
  for (const [key, value] of Object.entries(report)) {
    if (Array.isArray(value) && value[0]?.probe) value.forEach((r, i) => console.log(`${key}[${i}]: ${line(r)}`));
    else if (value && typeof value === "object" && "probe" in value) console.log(`${key}: ${line(value)}`);
  }
  if (report.window) console.log(`window "${report.window.title}": ${line(report.window.result)}\n  video: ${report.window.result.videoPath}`);
  if (report.soak) console.log(`soak: ${line(report.soak.result)}`);
  console.log(`helper processes left: ${(report.helpersAtEnd ?? []).length}`);
  console.log(`report: ${resolve(appDir, "dist/verify/report.json")}`);
  process.exit(report.ok ? 0 : 1);
}
process.exit(result.status ?? 0);

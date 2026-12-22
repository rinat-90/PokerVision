// Samples CPU and memory of the running PokerVision app (main process, its
// Electron helpers and the pv-capture helper) every few seconds, as NDJSON.
//
//   node scripts/sample-resources.mjs [intervalSeconds=10] [out.ndjson] [appDir]
//
// CPU is `ps` %CPU (percent of one core, averaged by ps over a short window).
// Memory is RSS in MB. Stops when the app exits.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";

const interval = Number(process.argv[2] ?? 10) * 1000;
const out = process.argv[3];
// Optional third argument: app directory to sample (default: the desktop app).
const appDir = process.argv[4] ? resolve(process.argv[4]) : resolve(import.meta.dirname, "..");

function snapshot() {
  const rows = execFileSync("ps", ["-A", "-o", "pid=,ppid=,%cpu=,rss=,args="], { encoding: "utf8" })
    .split("\n")
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(.*)$/))
    .filter(Boolean)
    .map(([, pid, ppid, cpu, rss, args]) => ({ pid: +pid, ppid: +ppid, cpu: +cpu, rss: +rss, args }));
  const prefix = `MacOS/Electron ${appDir}`;
  const main = rows.find((r) => r.args.endsWith(prefix) || r.args.includes(`${prefix} `));
  if (!main) return null;
  const tree = new Set([main.pid]);
  for (let changed = true; changed; ) {
    changed = false;
    // The captured test-pattern window is measured separately, not as part of the app.
    for (const r of rows)
      if (!tree.has(r.pid) && tree.has(r.ppid) && !r.args.includes("test-pattern")) (tree.add(r.pid), (changed = true));
  }
  const procs = rows.filter((r) => tree.has(r.pid));
  const helper = procs.find((r) => r.args.includes("build/pv-capture"));
  const sum = (list, key) => list.reduce((a, r) => a + r[key], 0);
  return {
    time: new Date().toISOString(),
    totalCpuPercent: +sum(procs, "cpu").toFixed(1),
    totalRssMb: +(sum(procs, "rss") / 1024).toFixed(1),
    mainRssMb: +(main.rss / 1024).toFixed(1),
    helperCpuPercent: helper ? helper.cpu : null,
    helperRssMb: helper ? +(helper.rss / 1024).toFixed(1) : null,
    processes: procs.length,
  };
}

for (;;) {
  const s = snapshot();
  if (!s) break;
  const line = JSON.stringify(s);
  if (out) appendFileSync(out, `${line}\n`);
  else console.log(line);
  await new Promise((r) => setTimeout(r, interval));
}

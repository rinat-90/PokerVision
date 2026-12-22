// Starts the simulator window. Arguments are passed through, for example:
//   pnpm sim --seed 42 --hands 3
//   pnpm sim --scenario 10-side-pot
// Run with --help for all options.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2).filter((a) => a !== "--");
// pnpm runs this in the package folder: make --out and --scenario paths relative to where the user ran it.
const base = process.env.INIT_CWD ?? process.cwd();
for (const flag of ["--out", "--scenario"]) {
  const i = args.indexOf(flag);
  const v = args[i + 1];
  if (i >= 0 && v && (v.includes("/") || flag === "--out")) args[i + 1] = resolve(base, v);
}
const child = spawn(require("electron"), [appDir, ...args], { stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 0));

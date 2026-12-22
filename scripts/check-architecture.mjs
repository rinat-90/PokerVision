// Architecture check: ground-truth isolation.
//
// Only the simulator (apps/simulator), its core (packages/sim-core) and the
// evaluation tools (packages/sim-evaluation) may touch simulator code or
// ground truth. Everything else, recognition above all, may not:
//   - import @poker-vision/sim-core, @poker-vision/sim-evaluation or @poker-vision/simulator,
//     or reach those folders by relative path;
//   - depend on them in package.json;
//   - mention ground-truth files (truth.ndjson, hand-history.json) in code.
// The simulator's renderer may not mention hidden information.
//
//   node scripts/check-architecture.mjs            check the repository
//   node scripts/check-architecture.mjs --self-test also prove the check catches planted violations
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ALLOWED = ["apps/simulator", "packages/sim-core", "packages/sim-evaluation"];
const FORBIDDEN_PACKAGES = ["@poker-vision/sim-core", "@poker-vision/sim-evaluation", "@poker-vision/simulator"];
const CODE = /\.(ts|tsx|mts|cts|js|mjs|cjs|swift)$/;
const SKIP_DIRS = new Set(["node_modules", "dist", "build", ".turbo", "coverage"]);

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name) || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* walk(path);
    else yield path;
  }
}

export function check(root) {
  const violations = [];
  for (const group of ["apps", "packages"]) {
    let entries = [];
    try {
      entries = readdirSync(join(root, group));
    } catch {
      continue;
    }
    for (const name of entries) {
      const pkg = `${group}/${name}`;
      const dir = join(root, group, name);
      if (!statSync(dir).isDirectory()) continue;
      const allowed = ALLOWED.includes(pkg);
      for (const file of walk(dir)) {
        const rel = relative(root, file).split(sep).join("/");
        const text = readFileSync(file, "utf8");
        if (file.endsWith("package.json") && !allowed) {
          const json = JSON.parse(text);
          for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"])
            for (const dep of Object.keys(json[field] ?? {}))
              if (FORBIDDEN_PACKAGES.includes(dep)) violations.push(`${rel}: depends on ${dep}`);
          continue;
        }
        if (!CODE.test(file)) continue;
        if (!allowed) {
          const specifiers = [...text.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)["'`]([^"'`]+)["'`]/g)].map((m) => m[1]);
          for (const spec of specifiers) {
            if (FORBIDDEN_PACKAGES.some((p) => spec === p || spec.startsWith(`${p}/`))) violations.push(`${rel}: imports ${spec}`);
            else if (/(^|\/)(apps\/simulator|sim-core|sim-evaluation)(\/|$)/.test(spec) || /\.\.\/simulator(\/|$)/.test(spec))
              violations.push(`${rel}: imports simulator code by path (${spec})`);
          }
          for (const word of ["truth.ndjson", "hand-history.json"]) if (text.includes(word)) violations.push(`${rel}: mentions ground-truth file ${word}`);
        }
        if (rel.startsWith("apps/simulator/src/renderer/") && /\bhidden\b|holeCards/.test(text))
          violations.push(`${rel}: the renderer must not see hidden information`);
      }
    }
  }
  return violations;
}

function selfTest() {
  const root = mkdtempSync(join(tmpdir(), "arch-check-"));
  const put = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  try {
    put("packages/vision/src/ok.ts", `import { x } from "@poker-vision/poker-engine";\n`);
    put("packages/sim-core/src/index.ts", `export const truth = "truth.ndjson";\n`);
    put("packages/sim-evaluation/src/compare.ts", `import "@poker-vision/sim-core";\n`);
    const clean = check(root);
    if (clean.length) throw new Error(`self-test: clean tree reported violations: ${clean.join("; ")}`);
    const planted = {
      "packages/vision/src/a.ts": `import { Hand } from "@poker-vision/sim-core";\n`,
      "packages/vision/src/b.ts": `const t = await import("../../sim-core/src/hand");\n`,
      "packages/video/src/c.ts": `readFileSync("run/truth.ndjson");\n`,
      "apps/desktop/src/d.ts": `const h = require("../../../apps/simulator/src/main/run");\n`,
      "apps/simulator/src/renderer/e.ts": `console.log(state.hidden);\n`,
      "packages/vision/package.json": `{"dependencies":{"@poker-vision/sim-evaluation":"workspace:*"}}\n`,
    };
    for (const [path, text] of Object.entries(planted)) put(path, text);
    const found = check(root);
    for (const path of Object.keys(planted))
      if (!found.some((v) => v.startsWith(path))) throw new Error(`self-test: planted violation not caught: ${path}`);
    console.log(`architecture self-test: all ${Object.keys(planted).length} planted violations caught`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
if (process.argv.includes("--self-test")) selfTest();
const violations = check(root);
if (violations.length) {
  console.error(`Architecture check FAILED (${violations.length}):\n  ${violations.join("\n  ")}`);
  process.exit(1);
}
console.log("Architecture check passed: no code outside the simulator and evaluation tools touches simulator code or ground truth.");

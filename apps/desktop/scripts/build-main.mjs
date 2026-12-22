// Bundles the Electron main process and preload script to CommonJS.
import { build } from "esbuild";

const common = {
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  sourcemap: true,
  logLevel: "info",
};

await build({ ...common, entryPoints: ["src/main/main.ts"], outfile: "dist/main/main.cjs" });
// Sandboxed preload scripts must be a single CommonJS file.
await build({ ...common, entryPoints: ["src/preload/preload.ts"], outfile: "dist/preload/preload.cjs" });

// Card and amount recognition worker (runs as a separate Node process).
await build({ ...common, entryPoints: ["src/main/recognition-worker.ts"], outfile: "dist/recognition/worker.cjs" });

// Real-capture verification app (pnpm verify:capture).
await build({ ...common, entryPoints: ["src/verify/verify-capture.ts"], outfile: "dist/verify/verify.cjs" });
const { writeFileSync } = await import("node:fs");
writeFileSync(
  "dist/verify/package.json",
  `${JSON.stringify({ name: "pokervision-verify-capture", private: true, main: "verify.cjs" }, null, 2)}\n`,
);

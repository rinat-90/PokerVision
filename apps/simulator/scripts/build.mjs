// Bundles main, preload and renderer with esbuild; copies static renderer files.
import { copyFileSync, mkdirSync } from "node:fs";
import { build } from "esbuild";

const node = { bundle: true, platform: "node", format: "cjs", target: "node22", external: ["electron"], sourcemap: true, logLevel: "warning" };
await build({ ...node, entryPoints: ["src/main/main.ts"], outfile: "dist/main/main.cjs" });
await build({ ...node, entryPoints: ["src/preload/preload.ts"], outfile: "dist/preload/preload.cjs" });
await build({ bundle: true, platform: "browser", format: "iife", target: "chrome130", entryPoints: ["src/renderer/renderer.ts"], outfile: "dist/renderer/renderer.js", sourcemap: true, logLevel: "warning" });
mkdirSync("dist/renderer", { recursive: true });
copyFileSync("src/renderer/index.html", "dist/renderer/index.html");
copyFileSync("src/renderer/styles.css", "dist/renderer/styles.css");
console.log("Simulator built: dist/");

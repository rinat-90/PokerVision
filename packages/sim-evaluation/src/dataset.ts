// Dataset layout: <root>/<split>/<recording>/{recording.mov, run/}
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const DEFAULT_DATASET = join(homedir(), "Movies", "PokerVision", "datasets", "cards-v1");
export const DEFAULT_NUMBERS_DATASET = join(homedir(), "Movies", "PokerVision", "datasets", "numbers-v1");
export type DatasetItem = { split: string; name: string; recording: string; runDir: string };

export function listSplit(root: string, split: string): DatasetItem[] {
  const dir = join(root, split);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .sort()
    .map((name) => ({ split, name, recording: join(dir, name, "recording.mov"), runDir: join(dir, name, "run") }))
    .filter((d) => existsSync(d.recording) && existsSync(join(d.runDir, "truth.ndjson")));
}

import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Where diagnostic tests write debug images.
 *
 * Tests must never write into `fixtures/`: doing so silently
 * overwrites tracked fixtures and leaves untracked files behind.
 * Set POKERVISION_DEBUG_DIR to keep the images somewhere specific.
 */
export function debugOutputPath(
  fileName: string
): string {
  const directory =
    process.env.POKERVISION_DEBUG_DIR ??
    join(tmpdir(), "pokervision-debug");

  mkdirSync(directory, { recursive: true });

  return join(directory, fileName);
}

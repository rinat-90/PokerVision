import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const RECORDING =
  fileURLToPath(
    new URL(
      "../../../video/fixtures/real/poker-table.mp4",
      import.meta.url
    )
  );

export default function requireDataset(): void {
  if (!existsSync(RECORDING)) {
    throw new Error(
      `Dataset tests need the local recording at ${RECORDING}. ` +
      "It is gitignored and not distributed with the repository."
    );
  }
}

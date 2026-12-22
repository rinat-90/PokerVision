import { defineConfig } from "vitest/config";

import { DATASET_TESTS } from "./vitest.config.js";

/**
 * Tests against the local recording of a real table
 * and its frames (packages/video/fixtures/real, gitignored).
 *
 * Fails loudly when the recording is missing; it never skips.
 * These decode video and run OCR, so they get a longer timeout.
 */
export default defineConfig({
  test: {
    include: DATASET_TESTS,
    globalSetup: ["./src/test-support/require-dataset.ts"],
    testTimeout: 60_000
  }
});

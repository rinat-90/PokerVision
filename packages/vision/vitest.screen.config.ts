import { defineConfig } from "vitest/config";

import { SCREEN_TESTS } from "./vitest.config.js";

/**
 * Live macOS screen-capture tests. Need the prebuilt helper
 * (packages/screen-capture-macos/build.sh) and Screen Recording
 * permission for the terminal running the tests.
 */
export default defineConfig({
  test: {
    include: SCREEN_TESTS,
    testTimeout: 30_000
  }
});

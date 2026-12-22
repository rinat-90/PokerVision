import { configDefaults, defineConfig } from "vitest/config";

/**
 * Default (deterministic) vision suite.
 *
 * Runs everything that needs only tracked files. Two groups run
 * through their own configs instead, because they need things a
 * clean checkout does not have:
 *
 *   - dataset tests (vitest.dataset.config.ts) read the local,
 *     gitignored recording of a real table. Run `pnpm test:dataset`.
 *   - screen tests (vitest.screen.config.ts) capture the live macOS
 *     screen and need Screen Recording permission. Run
 *     `pnpm test:screen`.
 *
 * Their results are reported separately in docs/MILESTONES.md; they
 * are not hidden.
 */
export const DATASET_TESTS = [
  "src/**/*-real-video.test.ts",
  "src/table/purple-table-detector-video.test.ts",
  "src/table/table-detection-pipeline.test.ts",
  "src/table/purple-table-detector.test.ts",
  "src/table/purple-table-diagnostics.test.ts",
  "src/table/purple-table-x-diagnostics.test.ts"
];

export const SCREEN_TESTS = [
  "src/**/*-screen.test.ts",
  "src/source/screen-frame-source.test.ts"
];

export default defineConfig({
  test: {
    exclude: [
      ...configDefaults.exclude,
      ...DATASET_TESTS,
      ...SCREEN_TESTS
    ]
  }
});

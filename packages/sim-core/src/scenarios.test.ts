import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { playScenario, scenarioActual, type ScenarioFile } from "./scenario.js";
import { handHistory, handHistoryText } from "./history.js";

const dir = join(import.meta.dirname, "..", "scenarios");
const scenarios: ScenarioFile[] = readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as ScenarioFile);

const REQUIRED = [
  "preflop fold",
  "limped pot",
  "single raise",
  "three-bet pot",
  "check and call",
  "check and raise",
  "multiple betting streets",
  "all-in",
  "multiway pot",
  "side pot",
  "split pot",
  "showdown",
  "hand ending without showdown",
];

describe("scripted scenarios match hand-written expected results", () => {
  it("covers every required scenario type", () => {
    const covered = new Set(scenarios.flatMap((s) => s.covers));
    for (const r of REQUIRED) expect(covered, r).toContain(r);
  });

  for (const s of scenarios) {
    it(`${s.id}: ${s.title}`, () => {
      const hand = playScenario(s);
      expect(scenarioActual(hand)).toEqual({ ...s.expected, labels: s.expected.labels ?? scenarioActual(hand).labels });
      // The text history renders without errors and names every seat.
      const text = handHistoryText(handHistory(hand));
      for (const name of Object.values(s.seats).map((v) => v[0])) expect(text).toContain(name);
    });
  }
});

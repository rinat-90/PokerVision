import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parsePainted } from "../shared/ipc";
import { parseOptions, type SimOptions } from "./options";
import { buildRun, truthLine, writeRunFiles } from "./run";

const scenarios = join(import.meta.dirname, "..", "..", "..", "..", "packages", "sim-core", "scenarios");
const opts = (argv: string[]) => parseOptions(argv) as SimOptions;

describe("options", () => {
  it("parses run options", () => {
    const o = opts(["--seed", "42", "--hands", "3", "--blinds", "25/50", "--stacks", "1000,2000,3000,4000,5000,6000", "--hero", "2", "--delay", "800"]);
    expect([o.seed, o.hands, o.smallBlind, o.bigBlind, o.hero, o.delayMs]).toEqual([42, 3, 25, 50, 1, 800]);
    expect(o.stacks).toEqual([1000, 2000, 3000, 4000, 5000, 6000]);
  });
  it("rejects bad values", () => {
    expect(() => parseOptions(["--hero", "7"])).toThrow(/1 to 6/);
    expect(() => parseOptions(["--stacks", "1,2"])).toThrow(/one value or six/);
    expect(() => parseOptions(["--bogus"])).toThrow(/Unknown option/);
    expect(() => parseOptions(["--money", "euros"])).toThrow(/--money/);
    expect(() => parseOptions(["--zoom", "2"])).toThrow(/--zoom/);
  });
});

describe("runs", () => {
  const fixed = new Date("2026-12-09T00:00:00Z");
  it("are deterministic for a seed", () => {
    const a = buildRun(opts(["--seed", "9", "--hands", "4"]), scenarios, fixed);
    const b = buildRun(opts(["--seed", "9", "--hands", "4"]), scenarios, fixed);
    expect(JSON.stringify(a.states)).toBe(JSON.stringify(b.states));
    expect(a.states.map((s) => s.stateId)).toEqual(a.states.map((_, i) => i));
  });
  it("load scenarios by id and write evaluation files", () => {
    const run = buildRun(opts(["--scenario", "10-side-pot"]), scenarios, fixed);
    const dir = mkdtempSync(join(tmpdir(), "sim-run-"));
    const files = writeRunFiles(run, opts(["--scenario", "10-side-pot", "--out", dir]), dir);
    const history = JSON.parse(readFileSync(files.historyJson, "utf8"));
    expect(history[0].result.finalStacks).toEqual({ 0: 6000, 1: 6000, 2: 5000, 3: 10000, 4: 10000, 5: 10000 });
    const line = JSON.parse(truthLine(run.states[3] as (typeof run.states)[number], 1234));
    expect(line).toMatchObject({ stateId: 3, wallClockMs: 1234, handId: "10-side-pot" });
    expect(Object.keys(line.hidden.holeCards)).toHaveLength(6);
  });
});

describe("painted messages", () => {
  it("accept only the current state and a plausible time", () => {
    expect(parsePainted({ stateId: 2, wallClockMs: 1000 }, 2, 1500)).toEqual({ stateId: 2, wallClockMs: 1000 });
    expect(parsePainted({ stateId: 1, wallClockMs: 1000 }, 2, 1500)).toBeNull();
    expect(parsePainted({ stateId: 2, wallClockMs: 1e12 }, 2, 1500)).toBeNull();
    expect(parsePainted("x", 2, 1500)).toBeNull();
  });
});

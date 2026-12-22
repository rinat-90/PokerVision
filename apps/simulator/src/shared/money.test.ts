import { describe, expect, it } from "vitest";
import { buildRun } from "../main/run";
import { parseOptions, type SimOptions } from "../main/options";
import { parsePainted } from "./ipc";
import { formatAmount, numberFields } from "./money";
import { join } from "node:path";

const scenarios = join(import.meta.dirname, "..", "..", "..", "..", "packages", "sim-core", "scenarios");

describe("amount formatting", () => {
  it("writes chips with thousands separators and cents with two decimals", () => {
    expect([0, 7, 999, 1000, 12345, 1234567].map((n) => formatAmount(n, "chips"))).toEqual(["0", "7", "999", "1,000", "12,345", "1,234,567"]);
    expect([0, 5, 50, 100, 12345, 100000007].map((n) => formatAmount(n, "cents"))).toEqual([
      "$0.00", "$0.05", "$0.50", "$1.00", "$123.45", "$1,000,000.07",
    ]);
  });
  it("rejects amounts that are not whole and safe", () => {
    expect(() => formatAmount(1.5, "chips")).toThrow();
    expect(() => formatAmount(-1, "chips")).toThrow();
    expect(() => formatAmount(2 ** 60, "cents")).toThrow();
  });
});

describe("amount fields", () => {
  it("lists pot, stacks and bets, with All-in as non-numeric", () => {
    const run = buildRun(parseOptions(["--scenario", "10-side-pot"]) as SimOptions, scenarios);
    const all = run.states.flatMap((s) => numberFields(s.event.visible, "cents"));
    expect(all.some((f) => f.field === "pot-side-1")).toBe(true);
    expect(all.some((f) => f.kind === "stack" && f.amount === null && f.text === "All-in")).toBe(true);
    expect(all.filter((f) => f.kind === "bet").every((f) => (f.amount ?? 0) > 0)).toBe(true);
    const first = numberFields(run.states[0]!.event.visible, "chips");
    expect(first.find((f) => f.field === "pot-total")).toMatchObject({ text: "0", amount: 0 });
  });
  it("number occluders are deterministic and only target numeric fields", () => {
    const o = parseOptions(["--seed", "5", "--hands", "3", "--number-occlusions", "0.8"]) as SimOptions;
    const a = buildRun(o, scenarios).states.map((s) => s.numberOcclusions);
    const b = buildRun(o, scenarios).states.map((s) => s.numberOcclusions);
    expect(a).toEqual(b);
    expect(a.flat().length).toBeGreaterThan(10);
  });
});

describe("painted extras", () => {
  it("accept measured rects and placed occluders, reject malformed ones", () => {
    const ok = parsePainted({ stateId: 1, wallClockMs: 10, fieldRects: { "seat-2-stack": [1, 2, 3, 4] }, numberOcclusions: [{ field: "pot-total", mode: "left", rect: [1, 2, 3, 4] }] }, 1, 10);
    expect(ok?.numberOcclusions?.[0]?.mode).toBe("left");
    expect(parsePainted({ stateId: 1, wallClockMs: 10, fieldRects: { "seat-9-stack": [1, 2, 3, 4] } }, 1, 10)).toBeNull();
    expect(parsePainted({ stateId: 1, wallClockMs: 10, numberOcclusions: [{ field: "x", mode: "everything", rect: [1, 2, 3, 4] }] }, 1, 10)).toBeNull();
    expect(parsePainted({ stateId: 1, wallClockMs: 10, fieldRects: { "pot-total": [1, 2, Infinity, 4] } }, 1, 10)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { trackAmounts } from "./temporal";

const step = (index: number, ms: number, state: string, text: string | null, reason: string | null = null) => ({
  index, firstFrame: index * 10, startWallClockMs: ms,
  fields: [{ field: "seat-0-bet", kind: "bet", state, amount: text ? { text } : null, reason }],
});

describe("trackAmounts", () => {
  it("records appear, change, unknown and clear events with timestamps", () => {
    const t = trackAmounts([
      step(0, 0, "empty", null),
      step(1, 100, "read", "50"),
      step(2, 900, "read", "150"),
      step(3, 1700, "unknown", null, "offCenter"),
      step(4, 2500, "empty", null),
    ]);
    expect(t.events.map((e) => [e.type, e.from, e.to, e.wallClockMs])).toEqual([
      ["appeared", "empty", "50", 100],
      ["changed", "50", "150", 900],
      ["becameUnknown", "150", "unknown", 1700],
      ["cleared", "unknown", "empty", 2500],
    ]);
    expect(t.events[2]?.reason).toBe("offCenter");
    expect(t.flickers).toEqual([]);
  });

  it("never fills an unknown with the previous value", () => {
    const t = trackAmounts([step(0, 0, "read", "50"), step(1, 100, "unknown", null, "unclearGlyph"), step(2, 200, "read", "50")]);
    expect(t.events.map((e) => e.to)).toEqual(["50", "unknown", "50"]);
    // Through an unknown is not a flicker (nothing was read in between).
    expect(t.flickers).toEqual([]);
  });

  it("reports A -> B -> A within 400 ms as a flicker without correcting it", () => {
    const t = trackAmounts([step(0, 0, "read", "50"), step(1, 1000, "read", "80"), step(2, 1200, "read", "50")]);
    expect(t.flickers).toEqual([{ field: "seat-0-bet", frame: 20, wallClockMs: 1200, values: ["50", "80", "50"], durationMs: 200 }]);
    expect(t.events.at(-1)?.to).toBe("50");
  });
});

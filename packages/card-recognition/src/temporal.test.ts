import { describe, expect, it } from "vitest";
import { trackTemporal, type ObservedValue, type TimedStep } from "./temporal";

const E: ObservedValue = { state: "empty", card: null, size: "large" };
const up = (card: string | null, size: "small" | "large" = "large"): ObservedValue => ({ state: card ? "faceUp" : "unclear", card, size });
const back: ObservedValue = { state: "faceDown", card: null, size: "small" };
const SLOTS = ["board-0", "board-1", "board-2", "board-3", "board-4", "seat-0-card-0", "seat-0-card-1", "seat-1-card-0", "seat-1-card-1"];
function step(i: number, values: Partial<Record<string, ObservedValue>>): TimedStep {
  return { stateIndex: i, firstFrame: i * 10, wallClockMs: 1000 + i * 100, ptsSec: i * 0.1, slots: Object.fromEntries(SLOTS.map((s) => [s, values[s] ?? E])) };
}

describe("temporal tracking", () => {
  it("follows a hand from hole cards to clearing", () => {
    const hero = { "seat-0-card-0": up("Ah"), "seat-0-card-1": up("Kd"), "seat-1-card-0": back, "seat-1-card-1": back };
    const flop = { ...hero, "board-0": up("2c"), "board-1": up("7d"), "board-2": up("9s") };
    const steps = [
      step(0, {}),
      step(1, { ...hero, "seat-0-card-0": up(null) }), // fading in: unknown first
      step(2, hero),
      step(3, flop),
      step(4, { ...flop, "board-3": up("Tc") }),
      step(5, { ...flop, "board-3": up("Tc"), "board-4": up("3h") }),
      step(6, { ...flop, "board-3": up("Tc"), "board-4": up("3h"), "seat-1-card-0": up("Qs", "small"), "seat-1-card-1": up("Qh", "small") }),
      step(7, {}),
    ];
    const r = trackTemporal(steps);
    expect(r.events.map((e) => e.type)).toEqual(["heroCards", "flop", "turn", "river", "showdownCards", "cardsCleared"]);
    expect(r.events[0]?.cards).toEqual(["Ah", "Kd"]);
    expect(r.events[0]?.wallClockMs).toBe(1200);
    expect(r.contradictions).toEqual([]);
    const ep = r.episodes.find((e) => e.slot === "seat-0-card-0");
    expect(ep).toMatchObject({ card: "Ah", startMs: 1100, firstConfirmedMs: 1200, endMs: 1700, unknownObservations: 1 });
    // A face-down card turned face up at showdown is one episode, not a contradiction.
    expect(r.episodes.filter((e) => e.slot === "seat-1-card-0")).toHaveLength(1);
  });

  it("reports an identity change instead of picking one", () => {
    const r = trackTemporal([step(0, { "board-0": up("2c") }), step(1, { "board-0": up("2d") })]);
    expect(r.contradictions).toHaveLength(1);
    expect(r.contradictions[0]?.type).toBe("identityChanged");
    expect(r.episodes[0]?.card).toBeNull();
    expect(r.episodes[0]?.identities).toEqual(["2c", "2d"]);
  });

  it("never invents a card for an episode that was never read", () => {
    const r = trackTemporal([step(0, { "board-0": up(null) }), step(1, { "board-0": up(null) }), step(2, {})]);
    expect(r.episodes[0]?.card).toBeNull();
    expect(r.events.filter((e) => e.type === "flop")).toEqual([]);
  });

  it("reports a turn card seen before the flop", () => {
    const r = trackTemporal([step(0, { "board-3": up("Tc") })]);
    expect(r.contradictions.map((c) => c.type)).toContain("boardOrder");
  });

  it("passes duplicates through as contradictions", () => {
    const r = trackTemporal([step(0, {})], [{ wallClockMs: 5, frame: 1, cards: ["Ah"] }]);
    expect(r.contradictions[0]).toMatchObject({ type: "duplicate", frame: 1 });
  });
});

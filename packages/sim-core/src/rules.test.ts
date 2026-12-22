import { describe, expect, it } from "vitest";
import { Hand } from "./hand.js";
import { DEFAULT_TABLE, generatedSetup, parseScriptLine, playGenerated, playScripted } from "./simulate.js";
import { scenarioSetup, type ScenarioFile } from "./scenario.js";
import type { HandSetup } from "./types.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const base = (): HandSetup => ({
  handId: "t",
  seats: ["A", "B", "C", "D", "E", "F"].map((name) => ({ name, stack: 10_000 })),
  button: 5,
  smallBlind: 50,
  bigBlind: 100,
  heroSeat: 0,
  seed: 3,
});
const run = (lines: string[], setup = base()) => playScripted(setup, lines.map(parseScriptLine));
const expectIllegal = (lines: string[], message: RegExp, setup = base()) => expect(() => run(lines, setup)).toThrow(message);

describe("rules: illegal actions are rejected", () => {
  it("rejects acting out of turn", () => expectIllegal(["s4 fold"], /expected seat 4 to act, but it is seat 3/));
  it("rejects checking when facing the big blind", () => expectIllegal(["s3 check"], /Check is not allowed.*100 to call/));
  it("rejects a raise below the minimum", () => expectIllegal(["s3 raise 150"], /below the minimum 200/));
  it("rejects a re-raise below the last raise size", () => expectIllegal(["s3 raise 400", "s4 raise 600"], /below the minimum 700/));
  it("rejects a bet when a bet exists", () => expectIllegal(["s3 bet 300"], /Bet is not allowed/));
  it("rejects a bet below the big blind postflop", () =>
    expectIllegal(["s3 call", "s4 fold", "s5 fold", "s6 fold", "s1 fold", "s2 check", "s2 bet 50"], /below the minimum 100/));
  it("rejects folding when checking is possible", () =>
    expectIllegal(["s3 call", "s4 fold", "s5 fold", "s6 fold", "s1 fold", "s2 fold"], /Fold is not allowed.*nothing to call/));
  it("rejects betting more than the stack", () => expectIllegal(["s3 raise 20000"], /exceeds the stack/));
  it("rejects a raise after a short all-in by a player who already acted", () => {
    const s = JSON.parse(readFileSync(join(import.meta.dirname, "..", "scenarios", "14-short-all-in.json"), "utf8")) as ScenarioFile;
    const lines = [...s.actions.slice(0, -1), "s3 raise 1000"];
    expect(() => playScripted(scenarioSetup(s), lines.map(parseScriptLine))).toThrow(/Raise is not allowed/);
  });
  it("rejects scripts that stop before the hand ends", () => expectIllegal(["s3 fold"], /not complete/));
  it("rejects stacks not larger than the big blind", () => {
    const setup = base();
    setup.seats[2] = { name: "C", stack: 100 };
    expect(() => new Hand(setup)).toThrow(/larger than the big blind/);
  });
});

describe("rules: positions and order", () => {
  it("posts blinds left of the button and starts preflop action left of the big blind", () => {
    const hand = new Hand(base());
    expect([hand.sbSeat, hand.bbSeat, hand.currentSeat]).toEqual([0, 1, 2]);
  });
  it("skips empty seats", () => {
    const setup = base();
    setup.seats[0] = null;
    setup.heroSeat = 1;
    const hand = new Hand(setup);
    expect([hand.sbSeat, hand.bbSeat, hand.currentSeat]).toEqual([1, 2, 3]);
  });
  it("heads-up: the button posts the small blind and acts first preflop, last postflop", () => {
    const setup = base();
    setup.seats = [{ name: "A", stack: 1000 }, null, null, { name: "D", stack: 1000 }, null, null];
    setup.button = 3;
    const hand = new Hand(setup);
    expect([hand.sbSeat, hand.bbSeat, hand.currentSeat]).toEqual([3, 0, 3]);
    hand.act({ type: "call" });
    hand.act({ type: "check" });
    expect(hand.currentSeat).toBe(0);
  });
  it("gives the big blind the option after limps", () => {
    const hand = run(["s3 call", "s4 call", "s5 fold", "s6 fold", "s1 call", "s2 raise 500", "s3 fold", "s4 fold", "s1 fold"]);
    // Four limps of 100; the raise to 500 is uncalled, so 400 is returned.
    expect(hand.getResult().payouts).toEqual({ 1: 400 });
    expect(hand.getResult().uncalled).toEqual([{ seat: 1, amount: 400, street: "preflop" }]);
  });
});

describe("generated hands", () => {
  const config = { ...DEFAULT_TABLE, seed: 42, startingStacks: [10_000, 3_000, 12_000, 2_500, 8_000, 6_000] };

  it("are identical for the same seed", () => {
    const a = playGenerated(generatedSetup(config, 5));
    const b = playGenerated(generatedSetup(config, 5));
    expect(JSON.stringify(a.events)).toBe(JSON.stringify(b.events));
  });

  it("differ between seeds", () => {
    const a = playGenerated(generatedSetup(config, 5));
    const b = playGenerated(generatedSetup({ ...config, seed: 43 }, 5));
    expect(JSON.stringify(a.events)).not.toBe(JSON.stringify(b.events));
  });

  it("1,000 hands conserve chips, reach every street, and agree with poker-engine at showdown", () => {
    const ends = new Set<string>();
    let sidePots = 0;
    for (let i = 0; i < 1000; i++) {
      const hand = playGenerated(generatedSetup(config, i)); // throws on any rule or engine disagreement
      const r = hand.getResult();
      ends.add(r.endStreet);
      if (r.pots.length > 1) sidePots++;
      const sum = (o: Record<number, number>) => Object.values(o).reduce((x, y) => x + y, 0);
      expect(sum(r.finalStacks)).toBe(sum(r.startStacks));
      expect(sum(r.payouts)).toBe(r.pots.reduce((x, p) => x + p.amount, 0));
      for (const e of hand.events) {
        const v = e.visible;
        const onTable = v.seats.reduce((x, s) => x + (s ? s.stack + s.bet : 0), 0) + v.pots.reduce((x, p) => x + p, 0);
        // Chips are conserved in every visible state (payout states included).
        expect(onTable, `${hand.setup.handId} ${e.type}`).toBe(sum(r.startStacks));
      }
    }
    expect([...ends].sort()).toEqual(["flop", "preflop", "river", "turn"]);
    expect(sidePots).toBeGreaterThan(0);
  });

  it("never shows another player's hole cards before showdown", () => {
    for (let i = 0; i < 200; i++) {
      const hand = playGenerated(generatedSetup(config, i));
      for (const e of hand.events) {
        if (e.visible.street === "showdown" || e.visible.street === "complete") continue;
        for (const s of e.visible.seats) {
          if (!s || s.seat === e.visible.heroSeat || !s.cards) continue;
          expect(s.cards).toEqual(["back", "back"]);
        }
      }
    }
  });
});

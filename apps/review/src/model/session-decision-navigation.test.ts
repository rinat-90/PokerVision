import {
  describe,
  expect,
  it,
} from "vitest";

import type {
  SessionDecision,
} from "./session-decisions";

import {
  getAdjacentSessionDecision,
} from "./session-decision-navigation";

function createDecision(
  handId: string,
  actionIndex: number,
): SessionDecision {
  return {
    handId,
    decision: {
      actionIndex,
      street: "flop",
      action: "call",
      amount: 100,
      pot: 300,
      callAmount: 100,
      status: "analyzed",
    },
  };
}

describe("getAdjacentSessionDecision", () => {
  const decisions = [
    createDecision("A", 1),
    createDecision("A", 4),
    createDecision("B", 2),
  ];

  it("returns next decision", () => {
    expect(
      getAdjacentSessionDecision(
        decisions,
        decisions[0],
        "next",
      ),
    ).toEqual(decisions[1]);
  });

  it("returns previous decision", () => {
    expect(
      getAdjacentSessionDecision(
        decisions,
        decisions[1],
        "previous",
      ),
    ).toEqual(decisions[0]);
  });

  it("moves to a decision in the next hand", () => {
    expect(
      getAdjacentSessionDecision(
        decisions,
        decisions[1],
        "next",
      ),
    ).toEqual(decisions[2]);
  });

  it("moves to a decision in the previous hand", () => {
    expect(
      getAdjacentSessionDecision(
        decisions,
        decisions[2],
        "previous",
      ),
    ).toEqual(decisions[1]);
  });

  it("returns null before the first decision", () => {
    expect(
      getAdjacentSessionDecision(
        decisions,
        decisions[0],
        "previous",
      ),
    ).toBeNull();
  });

  it("returns null after the last decision", () => {
    expect(
      getAdjacentSessionDecision(
        decisions,
        decisions[2],
        "next",
      ),
    ).toBeNull();
  });

  it("returns null for an empty decision list", () => {
    expect(
      getAdjacentSessionDecision(
        [],
        null,
        "next",
      ),
    ).toBeNull();
  });
});
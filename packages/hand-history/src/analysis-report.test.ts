import {
  describe,
  expect,
  it
} from "vitest";

import {
  createRange
} from "@poker-vision/poker-engine";

import {
  analyzeHandHistory
} from "./analyze-hand-history.js";

import {
  createAnalysisReport
} from "./analysis-report.js";

import type {
  HandHistory
} from "./types.js";

describe("createAnalysisReport", () => {
  it("creates a clean report from hand analysis", () => {
    const hand: HandHistory = {
      id: "report-test-hand",
      gameFormat: "cash",
      smallBlind: 1,
      bigBlind: 2,
      ante: 0,

      players: [
        {
          id: "hero",
          name: "Hero",
          position: "BTN",
          startingStack: 200,
          holeCards: [
            {
              rank: "A",
              suit: "hearts"
            },
            {
              rank: "A",
              suit: "diamonds"
            }
          ]
        },
        {
          id: "villain",
          name: "Villain",
          position: "BB",
          startingStack: 200
        }
      ],

      forcedBets: [
        {
          playerId: "hero",
          type: "small_blind",
          amount: 1
        },
        {
          playerId: "villain",
          type: "big_blind",
          amount: 2
        }
      ],

      streets: [
        {
          street: "preflop",
          board: [],
          actions: [
            {
              playerId: "hero",
              type: "raise",
              amount: 5,
              amountType: "contribution",
              street: "preflop"
            },
            {
              playerId: "villain",
              type: "call",
              amount: 4,
              amountType: "contribution",
              street: "preflop"
            }
          ]
        },

        {
          street: "flop",
          board: [
            {
              rank: "2",
              suit: "clubs"
            },
            {
              rank: "7",
              suit: "diamonds"
            },
            {
              rank: "K",
              suit: "spades"
            }
          ],
          actions: [
            {
              playerId: "villain",
              type: "check",
              amount: 0,
              amountType: "contribution",
              street: "flop"
            },
            {
              playerId: "hero",
              type: "bet",
              amount: 10,
              amountType: "contribution",
              street: "flop"
            },
            {
              playerId: "villain",
              type: "call",
              amount: 10,
              amountType: "contribution",
              street: "flop"
            }
          ]
        },

        {
          street: "turn",
          board: [
            {
              rank: "2",
              suit: "clubs"
            },
            {
              rank: "7",
              suit: "diamonds"
            },
            {
              rank: "K",
              suit: "spades"
            },
            {
              rank: "3",
              suit: "hearts"
            }
          ],
          actions: [
            {
              playerId: "villain",
              type: "check",
              amount: 0,
              amountType: "contribution",
              street: "turn"
            },
            {
              playerId: "hero",
              type: "check",
              amount: 0,
              amountType: "contribution",
              street: "turn"
            }
          ]
        },

        {
          street: "river",
          board: [
            {
              rank: "2",
              suit: "clubs"
            },
            {
              rank: "7",
              suit: "diamonds"
            },
            {
              rank: "K",
              suit: "spades"
            },
            {
              rank: "3",
              suit: "hearts"
            },
            {
              rank: "9",
              suit: "clubs"
            }
          ],
          actions: [
            {
              playerId: "villain",
              type: "bet",
              amount: 20,
              amountType: "contribution",
              street: "river"
            },
            {
              playerId: "hero",
              type: "call",
              amount: 20,
              amountType: "contribution",
              street: "river"
            }
          ]
        }
      ]
    };

    const analysis =
      analyzeHandHistory(
        hand,
        {
          heroPlayerId: "hero",
          villainRange:
            createRange([
              "QQ",
              "JJ",
              "TT",
              "AK"
            ])
        }
      );

    const report =
      createAnalysisReport(
        analysis
      );

    expect(report.handId)
      .toBe("report-test-hand");

    expect(report.summary)
      .toEqual({
        totalDecisionPoints: 4,
        analyzedDecisionPoints: 4,
        skippedDecisionPoints: 0,
        callDecisions: 1
      });

    expect(report.decisions)
      .toHaveLength(4);

    expect(
      report.decisions.map(
        (decision) =>
          decision.action
      )
    )
      .toEqual([
        "raise",
        "bet",
        "check",
        "call"
      ]);

    expect(
      report.decisions.every(
        (decision) =>
          decision.status ===
          "analyzed"
      )
    )
      .toBe(true);

    expect(
      report.decisions.every(
        (decision) =>
          decision.equity !==
          undefined
      )
    )
      .toBe(true);

    expect(
      report.decisions.every(
        (decision) =>
          decision.decision !==
          undefined
      )
    )
      .toBe(true);

    const betDecision =
      report.decisions.find(
        (decision) =>
          decision.action ===
          "bet"
      );

    expect(betDecision)
      .toMatchObject({
        actionIndex: 3,
        street: "flop",
        action: "bet",
        amount: 10,
        status: "analyzed"
      });

    expect(
      betDecision?.equity
    ).toBeGreaterThan(0);

    expect(
      betDecision?.expectedValue
    ).toBeDefined();

    const checkDecision =
      report.decisions.find(
        (decision) =>
          decision.action ===
          "check"
      );

    expect(checkDecision)
      .toMatchObject({
        actionIndex: 6,
        street: "turn",
        action: "check",
        amount: 0,
        status: "analyzed"
      });

    expect(
      checkDecision?.equity
    ).toBeGreaterThan(0);

    expect(
      checkDecision?.expectedValue
    ).toBeDefined();

    expect(
      checkDecision?.pot
    ).toBe(32);

    expect(
      checkDecision?.callAmount
    ).toBe(0);

    const callDecision =
      report.decisions.find(
        (decision) =>
          decision.action ===
          "call"
      );

    expect(callDecision)
      .toMatchObject({
        actionIndex: 8,
        street: "river",
        action: "call",
        amount: 20,
        status: "analyzed"
      });

    expect(
      callDecision?.equity
    ).toBeGreaterThan(0);

    expect(
      callDecision?.potOdds
    ).toBeDefined();

    expect(
      callDecision?.expectedValue
    ).toBeDefined();

    expect(
      report.decisions.every(
        (decision) =>
          decision.skipReason ===
          undefined
      )
    )
      .toBe(true);
  });
});
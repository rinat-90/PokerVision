import {
  describe,
  expect,
  it,
} from "vitest";

import {
  getReviewKeyboardAction,
} from "./review-keyboard-shortcuts";

describe("review keyboard shortcuts", () => {
  it.each([
    ["1", "overview"],
    ["2", "decisions"],
    ["3", "results"],
    ["4", "notes"],
    ["5", "compare"],
  ] as const)(
    "maps %s to %s",
    (key, tab) => {
      expect(
        getReviewKeyboardAction(key),
      ).toEqual({
        type: "select-workspace-tab",
        tab,
      });
    },
  );

  it("maps n to next unreviewed", () => {
    expect(
      getReviewKeyboardAction("n"),
    ).toEqual({
      type: "next-unreviewed",
    });

    expect(
      getReviewKeyboardAction("N"),
    ).toEqual({
      type: "next-unreviewed",
    });
  });

  it("ignores unknown keys", () => {
    expect(
      getReviewKeyboardAction("x"),
    ).toBeNull();

    expect(
      getReviewKeyboardAction("Escape"),
    ).toBeNull();
  });
});
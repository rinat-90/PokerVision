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

  it("maps j to previous decision", () => {
    expect(
      getReviewKeyboardAction("j"),
    ).toEqual({
      type: "previous-decision",
    });

    expect(
      getReviewKeyboardAction("J"),
    ).toEqual({
      type: "previous-decision",
    });
  });

  it("maps k to next decision", () => {
    expect(
      getReviewKeyboardAction("k"),
    ).toEqual({
      type: "next-decision",
    });

    expect(
      getReviewKeyboardAction("K"),
    ).toEqual({
      type: "next-decision",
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
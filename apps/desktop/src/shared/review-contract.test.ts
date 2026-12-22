import { describe, expect, it } from "vitest";
import { parseFrameIndex } from "./review-contract";

describe("review IPC validation", () => {
  it("accepts only whole frame numbers inside the recording", () => {
    expect(parseFrameIndex(0, 10)).toBe(0);
    expect(parseFrameIndex(9, 10)).toBe(9);
    for (const bad of [10, -1, 1.5, "3", null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) expect(parseFrameIndex(bad, 10)).toBeNull();
  });
});

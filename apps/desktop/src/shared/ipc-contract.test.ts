import { describe, expect, it } from "vitest";
import { blockedReasonFor, parseRecordingPath, parseWindowId } from "./ipc-contract";

describe("parseWindowId", () => {
  it("accepts positive 32-bit integers", () => {
    expect(parseWindowId(1)).toBe(1);
    expect(parseWindowId(0xffffffff)).toBe(0xffffffff);
  });

  it.each([0, -1, 1.5, Number.NaN, 2 ** 32, "12", null, undefined, {}, [3]])("rejects %s", (value) => {
    expect(parseWindowId(value)).toBeNull();
  });
});

describe("parseRecordingPath", () => {
  it("accepts ordinary strings and rejects others", () => {
    expect(parseRecordingPath("/Users/x/Movies/PokerVision/a.mp4")).toBe("/Users/x/Movies/PokerVision/a.mp4");
    expect(parseRecordingPath("")).toBeNull();
    expect(parseRecordingPath("a\0b")).toBeNull();
    expect(parseRecordingPath(42)).toBeNull();
    expect(parseRecordingPath("x".repeat(5000))).toBeNull();
  });
});

describe("blockedReasonFor", () => {
  it("blocks Global Poker windows by title, app name or bundle id", () => {
    expect(blockedReasonFor({ title: "Global Poker - Table 12", appName: "Google Chrome", bundleId: "com.google.Chrome" })).toBeDefined();
    expect(blockedReasonFor({ title: "Lobby", appName: "GlobalPoker", bundleId: "" })).toBeDefined();
    expect(blockedReasonFor({ title: "", appName: "Poker", bundleId: "com.globalpoker.desktop" })).toBeDefined();
  });

  it("allows other windows", () => {
    expect(blockedReasonFor({ title: "PokerVision Simulator", appName: "Electron", bundleId: "com.github.Electron" })).toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";
import { LineSplitter, parseHelperLine } from "./helper-protocol";

describe("parseHelperLine", () => {
  it("parses known messages", () => {
    expect(parseHelperLine('{"type":"permission","granted":false}')).toEqual({ type: "permission", granted: false });
    expect(parseHelperLine('{"type":"started","windowId":7,"width":1200,"height":800,"maxFps":30}')).toEqual({
      type: "started",
      windowId: 7,
      width: 1200,
      height: 800,
      maxFps: 30,
    });
    expect(parseHelperLine('{"type":"error","code":"permission_denied","message":"no"}')).toEqual({
      type: "error",
      code: "permission_denied",
      message: "no",
    });
  });

  it("rejects malformed or unknown messages instead of guessing", () => {
    expect(parseHelperLine("not json")).toBeNull();
    expect(parseHelperLine("[]")).toBeNull();
    expect(parseHelperLine('{"type":"permission","granted":"yes"}')).toBeNull();
    expect(parseHelperLine('{"type":"started","windowId":7}')).toBeNull();
    expect(parseHelperLine('{"type":"surprise"}')).toBeNull();
    expect(parseHelperLine('{"type":"windows","windows":[{"id":1}]}')).toBeNull();
    expect(
      parseHelperLine(
        '{"type":"stats","fps":"30","width":1,"height":1,"framesCaptured":1,"framesIdle":0,"helperCpuPercent":1,"secondsSinceLastFrame":0,"recording":false}',
      ),
    ).toBeNull();
  });

  it("parses a recording result", () => {
    const line = JSON.stringify({
      type: "recordingStopped",
      videoPath: "/a.mp4",
      timestampsPath: "/a.frames.ndjson",
      framesWritten: 10,
      framesDropped: 0,
      durationSec: 1.5,
      width: 100,
      height: 80,
      bytes: 1234,
      playable: true,
    });
    expect(parseHelperLine(line)).toMatchObject({ type: "recordingStopped", framesWritten: 10, playable: true });
  });
});

describe("LineSplitter", () => {
  it("keeps partial lines until they are complete", () => {
    const splitter = new LineSplitter();
    expect(splitter.push('{"a":1}\n{"b"')).toEqual(['{"a":1}']);
    expect(splitter.push(':2}\n\n')).toEqual(['{"b":2}']);
    expect(splitter.push("")).toEqual([]);
  });
});

describe("parseHelperLine: interruptions", () => {
  const stopped = {
    type: "recordingStopped",
    videoPath: "/r.mov",
    timestampsPath: "/r.frames.ndjson",
    eventsPath: "/r.events.ndjson",
    framesWritten: 10,
    framesDropped: 0,
    durationSec: 40,
    width: 2,
    height: 2,
    playable: true,
  };
  const gap = { afterFrame: 4, beforeFrame: 5, startPtsSec: 1, endPtsSec: 31, durationSec: 30, startWallClockMs: 1, endWallClockMs: 30001 };

  it("accepts gaps and the events path on recordingStopped", () => {
    expect(parseHelperLine(JSON.stringify({ ...stopped, gaps: [gap] }))).toMatchObject({ gaps: [gap], eventsPath: "/r.events.ndjson" });
  });

  it("rejects malformed gaps", () => {
    expect(parseHelperLine(JSON.stringify({ ...stopped, gaps: [{ ...gap, durationSec: "30" }] }))).toBeNull();
    expect(parseHelperLine(JSON.stringify({ ...stopped, gaps: gap }))).toBeNull();
  });

  it("parses system events", () => {
    expect(parseHelperLine('{"type":"systemEvent","event":"screenLocked","wallClockMs":5}')).toEqual({
      type: "systemEvent",
      event: "screenLocked",
      wallClockMs: 5,
    });
    expect(parseHelperLine('{"type":"systemEvent","event":"screenLocked"}')).toBeNull();
  });
});

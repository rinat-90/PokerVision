// Runs against the REAL Swift helper (build it first with `pnpm build:helper`).
// These tests cover the paths that work without Screen Recording permission.
// They are not evidence that capture works: that needs the manual checklist.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { CaptureEvent } from "../shared/ipc-contract";
import { CaptureService, recordingBaseName } from "./capture-service";

const helperPath = resolve(__dirname, "../../build/pv-capture");
const isMac = process.platform === "darwin";

function makeService(events: CaptureEvent[] = []) {
  return new CaptureService({
    helperPath,
    recordingsDir: mkdtempSync(join(tmpdir(), "pv-desktop-test-")),
    ownPid: process.pid,
    emit: (e) => events.push(e),
  });
}

describe("recordingBaseName", () => {
  it("is sortable and filesystem-safe", () => {
    expect(recordingBaseName(new Date(2026, 11, 8, 9, 5, 3))).toBe("recording-2026-12-08_09-05-03");
  });
});

describe("CaptureService without a helper", () => {
  it("reports the helper as missing instead of failing silently", async () => {
    const service = new CaptureService({
      helperPath: "/nonexistent/pv-capture",
      recordingsDir: tmpdir(),
      ownPid: process.pid,
      emit: () => {},
    });
    expect(await service.getPermission()).toMatchObject({ granted: false, helperAvailable: false });
    expect(await service.listWindows()).toMatchObject({ ok: false, error: { code: "helper_missing" } });
    expect(service.startPreview(1)).toMatchObject({ ok: false, error: { code: "helper_missing" } });
  });
});

describe.runIf(isMac)("CaptureService with the real helper", () => {
  it("has a built helper", () => {
    expect(existsSync(helperPath), `Build the helper first: ${helperPath}`).toBe(true);
  });

  it("reports permission as a boolean", async () => {
    const state = await makeService().getPermission();
    expect(state.helperAvailable).toBe(true);
    expect(typeof state.granted).toBe("boolean");
  });

  it("lists windows, or reports permission_denied when permission is missing", async () => {
    const service = makeService();
    const permission = await service.getPermission();
    const result = await service.listWindows();
    if (permission.granted) {
      expect(result.ok).toBe(true);
    } else {
      expect(result).toMatchObject({ ok: false, error: { code: "permission_denied" } });
    }
  });

  it("refuses to capture a window that was not listed", () => {
    expect(makeService().startPreview(123456)).toMatchObject({ ok: false, error: { code: "window_not_found" } });
  });

  it("refuses to record before a preview is running", async () => {
    const service = makeService();
    expect(await service.startRecording()).toMatchObject({ ok: false, error: { code: "invalid_state" } });
    expect(service.stopRecording()).toMatchObject({ ok: false, error: { code: "invalid_state" } });
  });
});

// The writer test uses synthetic frames. It proves the MP4 + timestamp writer
// produces a playable file; it is NOT evidence that window capture works.
describe.runIf(isMac)("pv-capture writer (synthetic frames)", () => {
  it("writes a playable H.264 MP4 and one timestamp line per frame", () => {
    const dir = mkdtempSync(join(tmpdir(), "pv-writer-test-"));
    const video = join(dir, "selftest.mp4");
    const timestamps = join(dir, "selftest.frames.ndjson");
    const out = execFileSync(helperPath, ["selftest-writer", "--out", video, "--timestamps", timestamps], {
      encoding: "utf8",
    });
    const result = JSON.parse(out.trim().split("\n").pop() ?? "{}");
    expect(result).toMatchObject({ type: "recordingStopped", framesWritten: 60, framesDropped: 0, playable: true });

    const lines = readFileSync(timestamps, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines).toHaveLength(60);
    for (let i = 1; i < lines.length; i++) {
      expect(lines[i].frame).toBe(i);
      expect(lines[i].ptsSec).toBeGreaterThan(lines[i - 1].ptsSec);
      expect(lines[i].wallClockMs).toBeGreaterThanOrEqual(lines[i - 1].wallClockMs);
    }

    const probe = spawnSync(
      "ffprobe",
      ["-v", "error", "-select_streams", "v:0", "-count_frames", "-show_entries", "stream=codec_name,width,height,nb_read_frames", "-of", "json", video],
      { encoding: "utf8" },
    );
    if (probe.status === null) return; // ffprobe not installed; the helper's own check above still ran
    const stream = JSON.parse(probe.stdout).streams[0];
    expect(stream).toMatchObject({ codec_name: "h264", width: 320, height: 240, nb_read_frames: "60" });
  });
});

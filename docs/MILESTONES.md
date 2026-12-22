# Weekly Milestone Report

One entry per week. Each entry lists what can actually be **demonstrated** (run by the owner), not only code or tests.

## Week of 2026-12-07

**Demonstrable now**
- The repository builds, typechecks and passes its deterministic tests (`pnpm build`, `pnpm typecheck`, `pnpm test`).
- Known failures stay visible: `pnpm test:dataset` (7 real-video recognition failures) and `pnpm test:screen` (3 failures without Screen Recording permission).

- **Desktop capture milestone (B1, B2): built and verified by Claude on the owner's Mac (2026-12-08/09). Awaiting the owner's manual verification.**
  - `pnpm desktop:dev` launches PokerVision. It lists capturable windows; windows of poker platforms that have not approved recording are shown but cannot be selected. It shows a live preview of the selected window, records it to H.264 in a fragmented QuickTime `.mov` with a per-frame timestamp sidecar, and shows FPS, resolution, frames, helper CPU and recording duration.
  - Permission detection and guidance. The app has no network access, a sandboxed renderer and validated IPC.
  - `pnpm desktop:verify-capture` runs the real-capture scenarios below against a test-pattern window. `pnpm desktop:verify-capture soak 900 mov` runs the 15-minute recording.

**Capture benchmark**

Setup:
- MacBook Pro, Apple M5 Pro (6 performance + 12 efficiency cores), 48 GB RAM, macOS 26.7.3, on battery.
- Workload: an animated 960×600 pt test-pattern window, captured at 1920×1200 px. Maximum 30 fps. H.264 High profile through AVAssetWriter (VideoToolbox; whether the hardware or software encoder was used was not checked). Variable frame rate, keyframe at least every 60 frames, target bitrate width×height×4 (about 9.2 Mbps).
- Preview: 4 fps JPEG, at most 960 px wide.
- CPU is `ps` %CPU, as a percentage of one core. Memory is RSS.

**15-minute continuous recording (2026-12-09, fragmented .mov, automated capture check, real frames)**

| Measure | Result |
|---|---|
| Duration | 900.0 s |
| Frames written / decoded by ffprobe | 26,459 / 26,459 |
| Dropped frames | 0 |
| Capture FPS (60 samples, every 15 s) | mean 29.4, minimum 29.1 |
| Timestamp sidecar | 26,459 lines, contiguous indexes, strictly increasing, largest frame gap 40 ms |
| File size | 89.2 MB (about 5.9 MB per minute, 0.79 Mbit/s on this simple pattern) |
| Helper CPU (91 samples, every 10 s) | mean 6.3%, range 5.4–7.3% |
| Whole process tree CPU (verify app + helper) | mean 8.4%. One sample hit 99.8% at the very end, while the verify app parsed the 26k-line sidecar; that is the check, not capture |
| Memory, whole tree | 268.5–274.2 MB RSS; mean 271.4 MB in minutes 2–4 and 272.3 MB in the last 2 minutes (+0.3%) |
| Memory, helper | 43.5–44.6 MB RSS, no growth |
| Resources after stop | no `pv-capture` process left |

The automated check runs the same `CaptureService` and helper as the app, without the React window, so the renderer's memory is not included above. The app's renderer was not soak-tested.

**Scenario results (all with real frames; every file decoded with ffprobe)**

| Scenario | Result |
|---|---|
| Manual, app UI: 4 min 16.8 s | 7,548 frames, 0 dropped, mean 29.4 fps, helper CPU 6.8% mean (7.9% max), 25.3 MB, all frames decode |
| Normal stop | 295 frames, all decode, timestamps ok |
| 5 consecutive recordings in one preview | 88 frames each, all decode, timestamps ok |
| 3 preview restarts, each with a recording | 60 frames each, all decode, no helper left between restarts |
| Captured window closed while recording | 182 frames, finalised, all decode, "window closed" reported, app back to idle, helper gone |
| Capture stopped while recording (quit path) | 148 frames, finalised, all decode |
| App quit with ⌘Q while recording (app UI) | 171 frames, finalised, all decode, helper gone |
| Helper force-killed (SIGKILL) while recording, MP4 | **not playable** ("moov atom not found") |
| Helper force-killed (SIGKILL) while recording, fragmented MOV | **playable**: 177 frames decode (about 6 of 8 s, up to the last 2-s fragment). This is why the app now records `.mov` |
| Mac locked and asleep about 16 minutes mid-recording (happened by itself on battery, 2026-12-08) | Recording survived, capture resumed at 29 fps after wake and unlock, file finalised and all 2,739 frames decode. **This exposed a timestamp defect, now fixed** (see below) |

**Defects found and fixed during verification**
1. Fragmented **MP4** writing made AVAssetWriter fail after 22 s and after 40 s (AVFoundation -11800 / OSStatus -16341). Fragmented **QuickTime .mov** does not show the problem: 15 minutes and 26,459 frames ran clean. The app records fragmented `.mov`; plain MP4 remains available in code.
2. Closing the captured window was first reported as a generic "capture interrupted". It is now reported as "window closed".
3. After the Mac slept, sidecar `wallClockMs` values were about 16 minutes too early. The host clock stops during sleep, and the wall-clock offset was measured only once. The offset is now measured per frame. Normal runs are re-verified; **a run across sleep has not been repeated since the fix.**

Note on timestamps across sleep: `ptsSec` and the video timeline use the host clock, so the time the Mac was asleep does not appear as a gap in them. Use `wallClockMs` for real elapsed time.

**Interruption checks (owner request, 2026-12-09)**

Each recording now also writes `….events.ndjson` (lock, unlock, display sleep and wake, system sleep and wake, start, stop) and reports every gap of more than 1 s without a frame. `node apps/desktop/scripts/analyze-recording.mjs <recording.mov>` checks a recording using only the files and ffprobe. Its checks:
- sidecar indexes are contiguous;
- `ptsSec` and `wallClockMs` strictly increase;
- the video timeline matches elapsed wall-clock time;
- ffprobe decodes exactly the sidecar's frames, each at its sidecar timestamp (no invented frames);
- the gaps are listed, with the events around them.

| Check | Status | Evidence |
|---|---|---|
| Lock and unlock during an active recording | **Verified** 2026-12-08, 10-minute run. The owner locked at 17:37:01 and unlocked at 17:38:35. All checks passed: 15,893 frames, all decoded, each within 0.83 ms of its sidecar time; largest timeline drift 13 ms. | [evidence/capture-lock-2026-12-08](evidence/capture-lock-2026-12-08/) |
| Monotonic timestamps after an interruption | **Verified** for lock/display sleep (same run). | same |
| Gap represented correctly | **Verified** for lock/display sleep. One gap of 59.7 s (17:37:31 → 17:38:31). It matches the display turning off and on in the macOS power log, not the lock itself. Frames kept arriving for 30 s after the lock, and resumed 4 s before the unlock. | same; `pmset -g log` |
| No invalid or fabricated frames | **Verified**: nothing is written while macOS sends no frames. The video holds the last frame until the next real one. | same |
| Video playable after interruption | **Verified** (lock/display sleep). | same |
| Sleep and wake during an active recording | **Verified** 2026-12-09. macOS slept twice while held-out dataset recordings were running (not triggered by me): 110 s in `heldout/seed-311` and 4 s in `heldout/seed-305`. Each time the events file logged lock, system sleep, display sleep, wake, unlock and display wake. One gap per recording matches the sleep. All analyzer checks passed: 1,857 and 1,785 frames, all decoded at their sidecar times; timeline drift ≤ 12 ms. | [evidence/card-recognition-2026-12-09/sleep-wake](evidence/card-recognition-2026-12-09/sleep-wake/) |
| Display sleep events in the events file | **Verified** 2026-12-09: the polled `displayAsleep`/`displayAwake` events appear in the sleep recordings above, and in a lock in `calibration/seed-202`. | same |

**Expected behaviour when macOS stops providing frames** (lock with display off, display sleep, system sleep, minimised window):
- The helper keeps the recording open, writes nothing, and resumes with the next real frame. No frames are duplicated or synthesised.
- The video timeline includes the time asleep, so `ptsSec`, the video and `wallClockMs` stay in step. A sleep shows as a frozen last frame for the gap's length. (Before 2026-12-09, `ptsSec` and the video skipped sleep time.)
- The gap appears in `recordingStopped.gaps` and in the summary `.json`, with frame numbers, timeline positions and wall-clock times. The events file says what macOS reported around it.
- macOS also sends no frames when the window content does not change. A gap is therefore not necessarily an interruption: the events file tells them apart.
- Known limit: a frame that ScreenCaptureKit queued just before a sleep but delivered after wake would be stamped after the gap. Not observed.

**Still not verified**
- The Screen Recording permission-denied flow inside the app; minimised windows, other Spaces, resizing during recording; the 4-hour soak (L5); a packaged, signed app.

**Manual verification checklist for the owner**
1. From the repository root run `pnpm install`, then `pnpm desktop:dev`. A "PokerVision" window opens.
2. If macOS asks about Screen Recording, allow **Electron**, quit PokerVision (⌘Q) and run `pnpm desktop:start`. If permission is missing, the app shows a yellow card with steps.
3. To open a safe window to capture, run `pnpm --filter @poker-vision/desktop exec electron test-pattern`. Or use any window you are authorised to record (not a poker platform that has not approved it).
4. Click **Refresh**, select "PokerVision Test Pattern", and click **Start preview**. Check that the preview moves, Capture FPS is about 25–30 and Resolution is shown.
5. Click **Record**. Check that a red "Recording" badge and a REC timer appear. Wait 30 s or more, then click **Stop recording**. Check that "Recording saved" shows the path, duration, frames (0 dropped) and size.
6. Click **Show in Finder** and open the `.mov` in QuickTime. It should play, matching what was on screen. Open the matching `.frames.ndjson` and check there is one line per frame.
7. Record again, press ⌃⌘Q to lock the screen, wait 30 s and unlock. Stop the recording, then check that it plays and the preview resumed after unlocking.
8. Record two or three short clips in a row. Each should play.
9. Record again and close the test-pattern window mid-recording. Check that a "window closed" notice appears, the recording is saved and playable, and the app returns to Idle.
10. Record again and quit with ⌘Q mid-recording. Then check that the last recording plays, and that `pgrep pv-capture` prints nothing.
11. Optional: `pnpm desktop:verify-capture` runs the automated scenarios (about 2 minutes, opens and closes the test pattern itself) and prints a summary.

**The owner manually verified the desktop app on 2026-12-09** ("everything appears to work correctly").

## Simulator milestone (B3), 2026-12-09

**Demonstrable now** (launch commands in [apps/simulator/README.md](../apps/simulator/README.md))
- `pnpm sim --scenario 04-three-bet` (or `pnpm sim --seed 42 --hands 5`) opens a fixed 1280×800 "PokerVision Simulator" window: a 6-seat NLHE table with our own CSS art. It waits for **Deal** so recording can start first.
- Every hand is legal by construction and deterministic from its seed or script. The hand history is exported as JSON and text.
- Ground truth: `truth.ndjson` holds one line per table state, stamped when the renderer reports the state painted. It contains the visible state and the hidden cards. It goes to `~/Movies/PokerVision/simulator/<run>/`.
- PokerVision lists the simulator window like any other, previews it and records it.
- `pnpm sim:compare <recording.mov> <run folder>` aligns the recorded frames with the truth states. It writes an HTML contact sheet (one recorded frame beside each state's truth) and checks the hand history against the scenario's hand-written expectation.

**First integrated demonstration** (2026-12-09, scenario 04-three-bet; files in [evidence/simulator-demo-2026-12-09](evidence/simulator-demo-2026-12-09/))
- The hand was recorded through the same `CaptureService` and helper as the app (scripted Record and Stop): 60 s, 569 frames, all decoded, 2560×1664.
- 24 truth states, **24 of 24 visible in the recording**. The frames are the same as the sidecar's (569 = 569).
- The hand history matches the hand-written expected result: final stacks, payouts, board and every action label.
- First attempt: 3 of 24 states were missing. Chromium stops painting a window that other windows cover, and the owner was using the Mac. Fixed with Chromium switches that keep occluded windows painting; the rerun had 24 of 24.

**Tests**
- sim-core, 34 tests:
  - 14 scenarios with hand-written expected results, covering all 13 requested situations plus a short all-in rule case;
  - 11 illegal-action rejections;
  - position and heads-up rules;
  - determinism;
  - 1,000 generated hands with chip conservation in every visible state, every street reached and side pots present;
  - no hidden cards visible before showdown.
- The tests caught three mistakes in my own expectations, not in the simulator.
- Simulator app: 5 tests. Evaluation: 3 tests.
- Every showdown is cross-checked against poker-engine's independent settlement.
- Architecture check (`pnpm check:architecture`, run before every `pnpm test`): no code outside `apps/simulator`, `packages/sim-core` and `packages/sim-evaluation` may import the simulator, depend on it, or mention ground-truth files. The simulator's renderer may not see hidden information. A self-test plants 6 violations and confirms all are caught.

**Not demonstrable yet**
- Card, bet, stack and pot recognition from real pixels; action detection; hand reconstruction from video; validated equity and decision analysis.


## Card recognition milestone (B4), 2026-12-09

**Demonstrable now**
- PokerVision has a **Review recordings** tab. You can:
  - open any recording;
  - run card recognition, which runs in a separate process on the recording's pixels and timestamps only;
  - step through frames and distinct visual states;
  - see a box around every card region (green: identified, amber dashed: unknown, blue: face down), with the recognised card and its confidence;
  - click a region for its rank and suit scores, margins, best candidate, and the reason it is unknown;
  - jump to the next unknown card or the next contradiction;
  - follow the hand's events (hero cards, flop, turn, river, showdown cards, cleared) with timestamps.
- Screenshots of the real app: [showdown](evidence/card-recognition-2026-12-09/desktop-review-showdown.png), [unknown covered card](evidence/card-recognition-2026-12-09/desktop-review-unknown.png), [flop](evidence/card-recognition-2026-12-09/desktop-review-flop.png).
- `pnpm cards:recognize <recording.mov>` does the same from the command line. `pnpm cards:score --recording <mov> --run <run folder>` compares one recording with its ground truth.

**Integrated demonstration** (scenario 12-showdown, 30% of states with an occluder, card fade-in; files in [evidence/card-recognition-2026-12-09/demo](evidence/card-recognition-2026-12-09/demo/))
- Recorded through PokerVision's capture code: 641 frames, 47.6 s, 2560×1664.
- Recognised inside the desktop app in about 3 s: 63 distinct visual states and 7 events. Hero A♦ 8♠; flop 8♦ 8♣ 3♠; turn 10♥; river 2♣; showdown K♥ Q♥; then cleared. No contradictions.
- Independent comparison with ground truth:
  - 15 of 15 readable card instances correct;
  - all 3 covered cards unknown;
  - 0 false positives in 194 non-readable instances (face down, empty, transitions).
  - One hand is a demonstration, not a benchmark.

**Held-out benchmark** (`pnpm cards:score`; [report](evidence/card-recognition-2026-12-09/heldout-report/report.json))
- Data: 20 held-out recordings, never used for templates, thresholds or fixtures. 400 hands simulated; 387 have frames, because 13 fell inside sleep or lock gaps. 47,310 frames; 17,881 distinct visual states; 77,705 card-region instances. The instance definition and splits are in TESTING_STRATEGY §2b.

| Metric | Result | 95% interval (Wilson; hand bootstrap) | Target | Status |
|---|---|---|---|---|
| F1 card identity accuracy (answered readable cards) | 4,673 / 4,673 = 100% | 99.918–100%; 100–100% | ≥ 99.9%, n ≥ 3,000 | **Met** |
| Rank accuracy / suit accuracy | 100% / 100% (4,673) | 99.918–100% | reported | — |
| F2 declined readable cards | 5 / 4,678 = 0.107% | 0.046–0.250%; 0–0.251% | ≤ 1%, n ≥ 3,000 | **Met** |
| Coverage | 99.89% | 99.75–99.95% | reported | — |
| F4 covered index returns unknown | 1,126 / 1,127 = 99.91% | — | 100%, n ≥ 500 | **Not met** (see below) |
| False positives, all non-readable instances | 2 / 73,027 | upper 0.01% | reported | — |
| ‑ face down / empty / transition | 0 / 17,775 · 1 / 6,255 · 0 / 47,870 | upper 0.02% · 0.09% · 0.01% | | |
| Per-card sample | min 62, max 119 instances, all 52 cards; no card wrong | | ≥ 25 each | **Met** |
| Lower part of card covered (index visible) | 637 / 637 correct | | reported | — |

**By position:** hero 1,479/1,481 correct (2 declined); flop slots 1,895/1,896; turn 386/386; river 241/241; opponents' showdown cards 672/674.
**By street:** preflop 1,196/1,198; flop 1,453/1,454; turn 694/694; river 502/502; showdown 738/740. There are no wrong answers in any position or street; the remainder were declined.

**Why F4 is not met.** One covered card (seed-317, frame 829, board 7♠) was answered "7♠". The recorded frame shows the card **uncovered** (checked by eye; crop in `heldout-report/failures`). macOS delivered no frames for 774 ms, and then delivered this frame with a timestamp 32 ms before the paint stamp of the state that added the occluder. The scorer therefore compared it with the covered state. The recognition answer matches the pixels.

The second false positive is the same effect: seed-314, frame 903. A card is still visible in a frame stamped at the moment the seat folded.

Both happened in recordings made while the Mac was heavily loaded or locked, when frames came irregularly. I report F4 as not met rather than adjusting the scorer after seeing held-out data. The underlying limit: **when frames arrive late or sparsely, a frame's timestamp can trail its content by a few hundred milliseconds.** Wall-clock alignment cannot detect this.

**A scorer change made after the first held-out run, reported openly.** The first run judged each visual state at the middle of its time on screen. With sparse frames, that reached into later table states that were never captured. Result: 12 false positives (F4 9/1,127, F2 32/4,678). Every one, checked by eye, showed pixels matching the answer. The scorer now judges a state 150 ms after it starts. Recognition outputs, templates and thresholds were not changed (the re-score used `--reuse`).

**Confidence calibration: not measurable yet.**
- No candidate was wrong on calibration or held-out data.
- Every accepted answer has confidence 0.50–0.75: the score is defined relative to the thresholds, so it barely varies.
- Confidence is therefore not yet informative. Calibrating it needs harder data, for example scaling, blur and other card art.

**Temporal tracking on held-out:** 1,761 events. 15 contradictions, all at sleep or lock gaps, where a new hand appeared without the table being seen empty. They are reported, not resolved.

**Performance** (Apple M5 Pro, 18 cores, 48 GB, macOS 26.7.3; 2560×1664 H.264 VFR recordings, max 30 fps):
- 215.5 frames/s end to end, including ffmpeg decoding: 18.7× real time over 68 minutes of recordings;
- recognition 1.25 ms per visual state on average (worst p95 2.1 ms, max 6.5 ms);
- node CPU 7.2 s per recorded minute (ffmpeg's decoding CPU not included);
- peak memory 332 MB.

**Defects found and fixed during this milestone** (all on template or calibration data, before the held-out run):
- Small (showdown) cards: the card's rounded-corner pixels were taken as the rank glyph, giving perfect but meaningless matches.
- The "0" of "10" was cut off by the index region.
- A hole card covered by an occluder hid the large-card size probe. The probe now checks both sides.
- Frame grouping by mean difference merged fade-in frames, so a card could appear in a group recognised as empty. Groups are now compared cell-wise with the group's first frame.
- `wilson()` could return an upper bound of 1.0000000000000002.

**Found, not fixed**
- During dataset recording, one recording (`heldout/seed-304`, first attempt) ended after 79 s with a normal stop. It happened while I ran the desktop test suite, which starts the capture helper. Suspected cause: a second ScreenCaptureKit client ended the running stream. Not confirmed. The recording was redone.
- The slot geometry in the simulator's `layout.ts` ignores card border widths (1–3 px), so occluders sit a few pixels off. Truth records the intended occluder; the effect on which instances count as covered has not been measured.

**Not demonstrable yet**
- Pot, stack and bet recognition; action detection; hand reconstruction.
- Any real poker client: these are simulator results only and say nothing about accuracy on a real client.

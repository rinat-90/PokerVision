# PokerVision desktop (macOS)

The PokerVision desktop app. This milestone covers window capture and recording only: there is no recognition, storage or strategy in the app yet.

## Commands (from the repository root)

```bash
pnpm install
pnpm desktop:dev              # builds the Swift helper, main, preload and renderer, then launches the app
pnpm desktop:start            # launches the last build without rebuilding
pnpm desktop:verify-capture   # automated real-capture scenarios against a test-pattern window (needs permission, unlocked screen)
pnpm desktop:verify-capture soak 900 mov   # 15-minute recording with resource samples
pnpm desktop:verify-capture window "PokerVision Simulator" 60   # scripted Record/Stop of a named window
pnpm --filter @poker-vision/desktop test
pnpm --filter @poker-vision/desktop typecheck
```

Requirements: macOS 14 or later, Xcode command-line tools (`swiftc`), Node 22, pnpm 10.

The app is started through macOS LaunchServices, so macOS asks for **Screen Recording permission for "Electron"** (the development build). This happens regardless of which terminal or IDE runs the command. Logs go to `apps/desktop/dist/logs/main.log`.

## Architecture

```
renderer (React, sandboxed, no Node)
   │  window.pokerVision  (typed API from the preload; src/shared/ipc-contract.ts)
   ▼
main process (Electron)  ── validates every IPC input, owns the state machine (CaptureService)
   │  spawn + stdin JSON commands / stdout NDJSON events
   ▼
pv-capture (Swift, ScreenCaptureKit + AVAssetWriter)  ── one window, one process per capture
```

- `native/pv-capture.swift`: the helper. Subcommands are `permission`, `request-permission`, `list-windows` and `capture`, plus `selftest-writer`, which is used only by an automated test. It captures with `SCContentFilter(desktopIndependentWindow:)`, so only the chosen window is captured, never the display. It writes H.264 through AVAssetWriter into a fragmented QuickTime `.mov` (the app's default) or a plain `.mp4`, plus a `*.frames.ndjson` sidecar with one line per written frame: `frame`, `ptsSec` (seconds from the first frame, matching the video timeline), `hostTimeSec`, `wallClockMs`, `width`, `height`.
- `src/main/capture-service.ts`: the capture state machine (`idle → starting → previewing → recording → previewing → stopping → idle`), helper lifecycle and the recording summary JSON.
- `src/main/helper-protocol.ts`: strict parser for helper messages. Unknown or malformed messages are dropped, never guessed.
- `src/main/main.ts`: window, security settings and IPC handlers.
- `src/renderer/`: the UI.
- `test-pattern/`: a harmless animated window (moving card, frame counter, clock) for verifying capture. It is not the poker simulator.
- `src/verify/verify-capture.ts`: automated real-capture scenarios: normal stop, consecutive recordings, preview restarts, window closed, capture stopped and helper force-killed while recording, plus a long soak.
- `scripts/sample-resources.mjs`: samples CPU and RSS of the app's process tree as NDJSON.

## Security

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`.
- A strict CSP: scripts and styles only from the app, images from the app and `data:` (the preview frames), no `connect-src`.
- All network requests other than `file:`, `data:` and `devtools:` are cancelled. Permission requests from the page (camera, microphone, notifications and so on) are denied.
- Navigation, `window.open` and `<webview>` are blocked.
- IPC handlers accept calls only from the app's own window and main frame. Window ids must be positive 32-bit integers **from the most recent window list**. Recording paths are chosen by the main process, never by the renderer. "Show in Finder" works only for files this session recorded.
- Capture only happens after the user selects a window and presses **Start preview**. Recording only happens after the user presses **Record**, with a red indicator and timer shown while it runs.
- The helper exits when its stdin closes, so it cannot outlive the app or record in the background. Closing the window quits the app. Quitting stops capture and finalises any recording first.
- Windows of poker platforms that have not approved recording are listed but cannot be selected.
- PokerVision's own windows are never offered for capture.

## Output

Recordings are written to `~/Movies/PokerVision/`:
- `recording-YYYY-MM-DD_HH-MM-SS.mov`: H.264 High profile in fragmented QuickTime (2-second fragments), variable frame rate (macOS only delivers frames when the window changes), up to 30 fps, at the window's pixel size (rounded down to even numbers).
- `….frames.ndjson`: per-frame timestamps. `ptsSec` and the video timeline include time the Mac was asleep, so they stay in step with `wallClockMs`.
- `….events.ndjson`: session events: start, stop, screen lock and unlock, display sleep and wake, system sleep and wake.
- The summary `.json` and the `recordingStopped` result list every gap of more than 1 s without a frame.

When macOS sends no frames (screen locked with the display off, display or system asleep, minimised window, or simply unchanged content), nothing is written. The video holds the last real frame until the next one; no frames are duplicated or invented.

Check any recording with `node scripts/analyze-recording.mjs <recording.mov>`. It verifies:
- the sidecar is contiguous and its times are monotonic;
- the timeline matches wall-clock time;
- ffprobe decodes exactly the sidecar's frames at their timestamps.

It also lists the gaps with nearby events.
- `….json`: summary with the window, result and capture benchmark (mean FPS, helper CPU).

## Known limitations

- Fragmented `.mov` keeps a recording playable up to the last 2-second fragment if the helper is force-killed or crashes (verified). Fragmented `.mp4` is not used: it made AVAssetWriter fail after 22–40 s with ScreenCaptureKit frames (-11800 / -16341). A plain `.mp4` interrupted by a crash is not playable.
- macOS sends no frames for a minimised window, for a window on another Space that is not being redrawn, or while the screen is locked. The recording continues and resumes when frames return. The UI shows how long it has been since the last frame.
- If the window is resized while recording, frames are scaled into the size the recording started with.
- Development builds only. There is no packaged or signed `.app` yet.


## Review recordings (card recognition)

The **Review recordings** tab opens a recording (`.mov` plus its `frames.ndjson`). **Run card recognition** analyses it in a separate process, using only the recording's pixels and timestamps, and saves `<recording>.cards.json` next to it. Recognition needs `ffmpeg`/`ffprobe` (Homebrew).

Navigation:
- the slider and ◀ ▶ step through frames (← →), and ⏮ ⏭ through distinct visual states (Shift+← →);
- **Next unknown card** and **Next contradiction** jump to the next problem.

Each card region has a box:
- green: identified, with card and confidence;
- amber dashed: unknown;
- blue: face down;
- red: contradiction.

Clicking a box or table row shows rank and suit scores, margins, the best candidate and why it is unknown. The Events list shows hero cards, flop, turn, river, showdown cards and cleared, with times; click an event to jump to it.

After a recording finishes, **Review with card recognition** opens it directly. From a terminal:

```bash
pnpm desktop:review ~/Movies/PokerVision/recording-<time>.mov [frame] [region] [--recognize]
```

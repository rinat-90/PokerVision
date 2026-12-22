# PokerVision

Can a desktop app watch a recorded poker table and turn pixels into data a program can check?

PokerVision records a window on macOS, reads the cards from the recording, and scores itself against a simulator that knows the right answers.

**Status:** experimental. It is a post-session research tool. It gives no advice during play, automates nothing, and is not endorsed by any poker platform.

## Results

Card recognition, measured on 20 recordings of the included simulator that were never used to build templates or set thresholds:

| Measure | Result |
|---|---|
| Answered cards that were correct | 4,673 of 4,673 |
| Readable cards left as "unknown" | 5 of 4,678 |
| Covered cards answered instead of "unknown" | 1 of 1,127 (the target was 0) |
| Speed | 215 frames per second on an Apple M5 Pro |

These are simulator results. **Real poker footage is harder and has not been measured.** The method, the missed target and a scoring change made after the first run are described in [docs/MILESTONES.md](docs/MILESTONES.md).

## How it works

```text
window or video file → frames → card regions → template matching → cards over time
                                                      ↑
simulator with known answers ──────────── independent scoring
```

- **It refuses to guess.** A weak match, or two close ones, gives "unknown".
- **It cannot cheat.** Recognition receives pixels and timestamps only. A script run before the tests checks that no recognition code can read the simulator's answers.
- **It can be traced.** Cards are read by matching templates, with no machine learning framework, so every answer has a score behind it.

## What is inside

| Part | Purpose |
|---|---|
| `apps/desktop` | Electron app that records a window and reviews recordings |
| `apps/simulator` | A poker table that records what it really showed |
| `packages/card-recognition` | Reads cards from recorded frames |
| `packages/numeric-recognition` | Reads pots, stacks and bets. In progress |
| `packages/sim-evaluation` | Scores recognition against the simulator |
| `packages/poker-engine` | Hand evaluation, pots, equity |
| `packages/hand-history`, `packages/hand-parser` | Hand model, replay and parsing |

## Run it

You need macOS 14 or later, Xcode command-line tools, Node.js 22, pnpm 10 and FFmpeg.

```bash
pnpm install
pnpm desktop:dev                      # the desktop app
pnpm sim --scenario 04-three-bet      # one simulated hand
pnpm test
```

macOS asks for Screen Recording permission the first time you record.

## Known limits

- The earlier video pipeline in `packages/vision` has not reconstructed a complete hand from real footage. Its dataset tests still fail, and the 7 failures are noted in [docs/MILESTONES.md](docs/MILESTONES.md).
- Hand validation still accepts some illegal betting sequences.
- Strategy analysis has not been checked against a solver.

# PokerVision Simulator

A minimal, deterministic 6-max No-Limit Hold'em table. It exists only to give computer-vision development reliable visual input with independent ground truth. It is not a game.

## Run

From the repository root:

```bash
pnpm sim --scenario 04-three-bet      # one scripted hand (scenarios in packages/sim-core/scenarios)
pnpm sim --seed 42 --hands 5          # seeded generated hands, button moves each hand
pnpm sim --help                       # all options: --delay, --blinds, --stacks, --hero, --button, --out, --autostart
```

The window ("PokerVision Simulator", fixed 1280×800) shows the table and waits. Select it in PokerVision, start recording, then click **Deal**. Each table state stays on screen for `--delay` ms (default 1500; showdown ×2, payout ×2.5). There is no animation: every state is drawn completely and stays still.

## Output (evaluation only)

`~/Movies/PokerVision/simulator/<run>/` contains:
- `truth.ndjson`: one line per table state, written once the renderer reports the state painted. It holds `wallClockMs`, the visible state (cards, names, stacks, bets, pots, labels, button, acting seat) and the hidden hole cards. The last line is `runComplete`.
- `hand-history.json` and `hand-history.txt`: the complete hand histories.
- `manifest.json`: options, seed, layout, window size and simulator version. Scenario runs include the expected result.

Recognition code must never read these files. `scripts/check-architecture.mjs` enforces this.

## Compare a recording with ground truth

```bash
pnpm sim:compare ~/Movies/PokerVision/recording-<time>.mov ~/Movies/PokerVision/simulator/<run>
```

This writes `<run>/comparison-<recording>/report.html`, with one recorded frame beside each state's truth, plus `report.json`. It checks that:
- decoded frames match the sidecar;
- the recording covers the run;
- every state appears in at least one frame;
- in scenario runs, the hand history matches the hand-written expectation.

## Structure

- `packages/sim-core`: rules, seeded dealing, scripted actions, policy, hand history, visible and hidden state. Tests and the 14 scenarios live there.
- `apps/simulator`: Electron window. Main builds the whole run up front and steps through it. The renderer receives only the visible state.
- `packages/sim-evaluation`: recording-versus-truth alignment and report.

## Security

Same defaults as the desktop app: context isolation, sandbox, no Node.js in the renderer, strict CSP (no inline styles or scripts), no network, a validated two-message IPC (`painted`, `start`), and no navigation or new windows. The renderer never receives hidden cards.

## Rules and limits

- Stacks must exceed the big blind.
- Fold is allowed only when facing a bet.
- A short all-in raise does not reopen betting.
- Uncalled bets are returned.
- Odd chips go to the first winner clockwise from the button.
- All players who reach showdown show their cards.
- Stacks reset each generated hand.
- Folded seats keep their "Fold" label until the hand ends.
- Hand names are categories only (for example "Two Pair").
- The recording's pixel size depends on the display's scaling: the window is fixed in points, not pixels.

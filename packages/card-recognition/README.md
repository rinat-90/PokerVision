# Card recognition

Recognises playing cards from **recorded video frames only**: a PokerVision
recording (`.mov`) and its `frames.ndjson` timestamps. It never reads simulator
code, state, DOM, events, ground truth or hidden cards. `scripts/check-architecture.mjs`
enforces this on every `pnpm test`.

Deterministic image processing and template matching, with no ML framework
and no external services. Needs `ffmpeg`/`ffprobe` (Homebrew) to decode recordings.

## Run

```bash
pnpm cards:recognize ~/Movies/PokerVision/recording-<time>.mov   # writes recording-<time>.cards.json
```

The same thing runs from the desktop app: **Review recordings → Open recording… → Run card recognition**.

## Architecture (one module per stage)

| Stage | Module | What it does |
|---|---|---|
| Frame extraction | `frames.ts` | Decodes every stored frame with ffmpeg (variable frame rate kept) and pairs frame *i* with sidecar line *i*. A count mismatch is an error, so frames are never invented or dropped. |
| Visual states | `pipeline.ts` | A frame starts a new visual state when any cell of a 160×100 grey thumbnail differs from the state's *first* frame by more than 3/255. Repeated frames are recognised once. |
| Table layout calibration | `layout.ts` + `profiles/sim-table-v1.json` | The profile (layout-specific data, separate from the algorithms) gives card regions in window points. Calibration finds the display scale and title-bar offset from the frame size and checks the felt colour. |
| Card-region detection | `slot.ts`, `recognize.ts` | Classifies each region as empty, face down (card back), face up (card paper) or unclear (covered, fading, unknown content) from colour statistics. Detects which seat has the large (hero) cards. |
| Rank and suit segmentation | `glyph.ts` | Cuts the card's index corner and checks it is clean paper, with nothing lying over it. Splits rank and small suit by row profile, takes red or black from the ink, and normalises each glyph to a fixed-size ink map. |
| Rank and suit recognition | `templates.ts` | Normalised cross-correlation against labelled templates (`templates/sim-table-v1.json`), with a penalty for different glyph proportions. Suits are only compared within their colour. |
| Confidence and rejection | `recognize.ts` | Rank and suit each need a score and a margin over the runner-up at or above calibrated thresholds; otherwise the answer is `unknown`, with the reason kept. Confidence is the weakest of the four relative to its threshold. |
| Duplicate detection | `recognize.ts` | One deck: a card read in two regions of the same frame makes both `unknown`, and a contradiction is logged. |
| Temporal tracking | `temporal.ts` | Card episodes per region (appearance, first confident reading, disappearance) and table events (hero cards, flop, turn, river, showdown cards, cards cleared), all with timestamps. Identity changes, board order problems and duplicates are reported as contradictions, never resolved silently. |
| Structured output | `pipeline.ts` | `<recording>.cards.json`: visual states with every region's state, answer, candidate, scores, reason and pixel rectangle; episodes; events; contradictions; performance. |

Independent evaluation lives in `packages/sim-evaluation`, the only code
that sees ground truth. It is used to:
- build templates from the template split (`pnpm cards:build-templates`);
- set thresholds on the calibration split (`pnpm cards:calibrate`);
- score the held-out split (`pnpm cards:score`).

## Tests

`pnpm --filter @poker-vision/card-recognition test` runs:
- recognition on card regions cut from real recordings (`fixtures/`, template split only): readable, "10", small showdown cards, face down, empty, index covered, lower part covered, fading in;
- temporal tracking rules;
- image helpers.

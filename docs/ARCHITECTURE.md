# Architecture

> **Status:** stack approved 2026-12-08 (D3): Electron + React + TypeScript, Swift helper (ScreenCaptureKit, Apple Vision where appropriate), SQLite. Offline recognition first, designed around timestamped frames and incremental observations, so permitted streaming (the simulator) uses the same path (D7).

## 1. Current architecture (as audited)

```
apps/cli ──────────► hand-history ──► poker-engine
apps/review (web) ─► hand-review ──► hand-history
packages/vision ───► video, hand-history, poker-engine, sharp, tesseract.js
screen-capture-macos (Swift, whole display → JPEG over stdout) ──► vision/ScreenFrameSource
```

Strengths: a clean canonical `HandHistory`, a well-tested engine, and pots/side pots.

Weaknesses:
- Vision is a set of per-feature detectors with their own trackers and no shared observation model.
- Most table facts arrive as hand-written metadata.
- Replay assumes a perfect action list.
- No app shell, no persistence, no recording.

## 2. Target pipeline and ownership

```
 Swift sidecar (pv-capture)                       TypeScript (Node, Electron main)                  React UI (Electron renderer)
 ───────────────────────────                      ─────────────────────────────────                 ────────────────────────────
 Window capture ─► Recorder (.mp4 + ts)
        │                 │
        └──► Frame reader (live or file)
               │
         Region extractor (layout profile)
               │
         Recognisers: card templates,            ─► Temporal Observation Tracker ─► Event Detector ─► Hand State Machine ─► Analysis ─► Panels
         Apple Vision OCR, colour/shape tests        (debounce, confidence fusion)     (typed events)     (rules-validated)       (engine)
               │                                                                                              │
         FrameObservation JSON (NDJSON) ─────────────────────────────────────────────────────────── SQLite store ◄┘
```

### Why this split
- **Swift for pixels.** ScreenCaptureKit (window capture), AVAssetWriter/AVAssetReader (record and decode), vImage/Core Image (crops and template matching), and Apple Vision `VNRecognizeTextRequest` (OCR) are native, hardware-accelerated and free. Today's Node path moves JPEGs through pipes, runs `sharp`, and starts tesseract.js workers. That path is the main performance bottleneck and the source of several test timeouts.
- **TypeScript for poker.** The engine, replay and analysis are the most mature, best-tested code in the repo. Rewriting them would waste that work.
- **Electron for the shell** (approved). Its Node main process imports the existing TS packages directly, and the React components in `apps/review` move into the renderer.
- One sidecar binary handles both live and recorded input, so recognition code is identical in both modes.

## 3. Interfaces

```ts
// Swift → TS (NDJSON, one line per processed frame)
interface FrameObservation {
  recordingId: string; frameIndex: number; captureTimeMs: number;  // real capture clock
  layoutProfile: string; tableFound: boolean; tableConfidence: number;
  seats: SeatObservation[];            // length = layout seat count
  board: CardObservation[];            // 0..5
  hero: CardObservation[];             // 0..2
  pot?: NumberObservation; dealerSeat?: IntObservation;
  dealerLogLines?: TextObservation[];  // P1
  debug?: { regionCropsPath?: string }
}
interface SeatObservation {
  seat: number; occupied: Obs<boolean>; sittingOut: Obs<boolean>;
  name?: TextObservation; stack?: NumberObservation; bet?: NumberObservation;
  hasCards: Obs<boolean>; actionLabel?: TextObservation; isActing: Obs<boolean>;
}
interface Obs<T> { value: T | null; confidence: number }   // null = not readable, never guessed
type CardObservation = Obs<{ rank: Rank; suit: Suit }>;

// Tracker → state machine
type TableEvent =
  | { type: "HandStarted"; t: TimeRange; handKey?: string; seats: SeatSnapshot[]; button?: number }
  | { type: "BlindPosted"; seat: number; amount: number; blind: "SB" | "BB"; t: TimeRange }
  | { type: "HoleCardsDealt"; heroCards?: [Card, Card]; t: TimeRange }
  | { type: "Action"; seat: number; action: "check"|"fold"|"call"|"bet"|"raise"|"all_in"; toAmount?: number; t: TimeRange }
  | { type: "BoardDealt"; street: "flop"|"turn"|"river"; cards: Card[]; t: TimeRange }
  | { type: "Showdown"; reveals: { seat: number; cards: [Card, Card] }[]; t: TimeRange }
  | { type: "PotAwarded"; seat: number; amount: number; t: TimeRange }
  | { type: "HandCompleted"; t: TimeRange };
// every event also carries { confidence: number; evidence: ObservationRef[] }

// State machine output
interface ObservedHandState {
  handId: string; status: "in_progress" | "complete" | "unreliable";
  table: { seats: number; smallBlind?: number; bigBlind?: number; button?: number };
  players: ObservedPlayer[];          // startingStack / currentStack may be null
  heroCards?: [Card, Card]; board: Card[]; street: Street;
  actions: ValidatedAction[]; contributions: Record<string, number>;
  pots: { amount: number; eligible: string[] }[];
  legalActions?: LegalActions; issues: StateIssue[];   // missing / contradictory / inferred-by-rule
}

// Analysis output
interface DecisionAnalysis {
  status: "ok" | "insufficient_information"; reasons?: string[];
  recommended?: { action: DecisionAction; size?: number };
  options: { action: DecisionAction; size?: number; ev?: Valued; notes: string[] }[];
  equity?: Valued; potOdds?: Valued; spr?: Valued; effectiveStack?: number;
  assumptions: string[]; confidence: "high" | "medium" | "low"; explanation: string;
}
interface Valued { value: number; kind: "exact" | "monte_carlo" | "heuristic"; stdError?: number; samples?: number; seed?: number }
```

## 4. Hand state machine (design)

States: `Idle → Preflop → Flop → Turn → River → Showdown → Complete`, plus `Unreliable`, which is absorbing for analysis but continues tracking until `HandCompleted`.

Rules applied to each incoming event:
1. **Idempotency.** An event equal to the last accepted event inside its time window is a duplicate and is dropped.
2. **Actor check.** The action must come from the player whose turn it is under replay order. If a different seat acts, the model checks whether a missed event explains the gap. A missed check or fold may be filled in **only** when the rules force it (for example the street advanced, so all live players must have acted) or when stacks and bets prove it. Each fill-in is recorded as an `inferred_by_rule` issue. Otherwise the event raises a `contradiction` issue.
3. **Amount check.** The bet or raise total must be ≥ the legal minimum (or all-in), and stack deltas must reconcile within the OCR tolerance. A mismatch triggers a re-read from the observation window; if it persists, `contradiction`.
4. **Street check.** Board events must arrive in order with the right card counts, and no card may appear twice.
5. **Pot reconciliation.** The pot computed by replay must match the OCR pot within tolerance at each street boundary.
6. **Side pots** come from `poker-engine` `pot-manager` (reused). Split pots come from settlement (reused).
7. **Seat changes** are accepted only between `HandCompleted` and `HandStarted`.

Built by **wrapping** `hand-history` replay and `poker-engine/game-state`, not rewriting them.

## 5. Package plan (no new microservices)

| Package | Change |
|---|---|
| `packages/capture-macos` (rename of `screen-capture-macos`) | Swift Package: window list, recorder, file reader, region extractor, recognisers, NDJSON output, CLI `pv-capture` |
| `packages/vision` | Shrinks to TS observation types, temporal tracker and event detector. Pixel code moves to Swift or is retired |
| `packages/hand-state` (new, small) | Observation-tolerant state machine over `hand-history` replay |
| `packages/poker-engine` | Seeded fast equity, exact enumeration, multiway, action comparison |
| `packages/store` (new, small) | SQLite via `better-sqlite3` |
| `apps/desktop` (new) | Electron shell. Reuses components from `apps/review` |
| `packages/simulator` (new) | **Minimal** NLHE simulator + renderer + ground-truth exporter (own artwork). A dev and validation tool only (D6) |
| `apps/review` | Frozen; components migrated into `apps/desktop` |

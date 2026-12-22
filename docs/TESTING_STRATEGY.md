# Testing Strategy and Acceptance Criteria

Rule: **a passing unit test or a green build is never evidence that the product works.** Product claims rest only on the measurements below, run on labelled data. Every result is stored as a dated report in `reports/` (created in Release A).

The system must report uncertainty explicitly. A value it cannot read is `unknown`. A hand it cannot fully reconstruct is `unreliable`. It never fills in events silently.

## 1. Datasets

| Id | Dataset | Contents | Produced in |
|---|---|---|---|
| DA | Release A set | ≥ 300 simulator frames sampled across ≥ 50 hands, held out from template creation; ≥ 1,500 card instances (≥ 25 per rank/suit combination) and ≥ 2,000 numeric fields | A2, A9 |
| DB | Release B set | ≥ 500 simulator hands, 6-max, covering all-ins, multiple all-ins, side pots, split pots, showdowns, sit-outs and seat changes; the full per-frame and per-event truth | B5 |
| DF | Fault-injected DB | DB event streams with dropped, duplicated, delayed and corrupted observations at known positions | B5 |
| DS | Soak | One continuous ≥ 4 h recording of the simulator window | A/B |
| DM | Maths references | Exhaustive 5-card enumeration; exact heads-up equities computed independently; hand-computed EV fixtures | C7 |
| DT | Text histories | Pluribus 100 hands, PokerStars fixtures (exist) | Exists |

Sample size rule. A threshold counts as met only when (a) the sample is at least the size stated and (b) the observed rate is ≥ the threshold. Reports also give the 95% Wilson interval.
- Zero errors in 3,000 trials bounds the error rate at about 0.1% (rule of three).
- Zero errors in 600 trials bounds it at about 0.5%.

## 2. Consolidated acceptance thresholds (approved 2026-12-08 with amendments, see §2a)

**Levels:**
- **Frame (F):** one field in one frame, before temporal fusion.
- **Event (E):** one detected poker event.
- **Hand (H):** a whole reconstructed hand.
- **Maths (M):** engine correctness.
- **Latency/resources (L):** speed, CPU, memory and stability.

**Release gate:** the release whose acceptance the metric blocks. "—" means reported but not blocking.

| Id | Level | Metric | Proposed threshold | Measurement method | Dataset | Min. sample | Failure handling | Blocks |
|---|---|---|---|---|---|---|---|---|
| F1 | Frame | Card recognition accuracy (board + hero), on non-abstained cards | ≥ 99.9% | Scorer compares recognised rank/suit to truth per card instance | DA | 3,000 card instances | Misreads become regression fixtures; raise the abstain margin; retemplate | A |
| F2 | Frame | Card abstain rate | ≤ 1% | Same run as F1 | DA | 3,000 | Abstain shows as unknown in the UI; investigate glyph scale/blur | A |
| F3 | Frame | Pot / stack / bet exact-value accuracy (single frame) | ≥ 98% | Parsed number vs truth | DA | 2,000 fields | Errors feed the temporal fusion design; the digit-template fallback is triggered if < 95% | A |
| F4 | Frame | Unreadable fields reported as unknown (not guessed) | 100% | Masked or occluded ROIs must yield `null` | DA (masked) | 500 masked fields | Any guessed value is a P0 bug | A |
| F5 | Frame | Name exact match | ≥ 98% | String match after normalisation | DB | 2,000 | Fuzzy match to the seat's previous name, flagged | B |
| F6 | Frame | Button, occupied, folded, actor flags | ≥ 99.5% each | Per-flag comparison | DB | 3,000 per flag | Temporal fusion; flag contradictions | B |
| E1 | Event | Action detection precision (per action type) | ≥ 99.5% | Event matching (seat, type, amount, street) vs truth | DB | 3,000 actions | False events become fixtures; tighten evidence rules | B |
| E2 | Event | Action detection recall | ≥ 99% | Same | DB | 3,000 actions | Missed events must show up as issues (see H4) | B |
| E3 | Event | Amount accuracy on detected bets/raises (after fusion) | ≥ 99.5% exact | Same | DB | 1,500 amount events | Reconciliation against stacks/pot; flag mismatches | B |
| H1 | Hand | Complete-and-exact reconstruction | ≥ 95% of hands | Reconstructed history must equal truth exactly (players, stacks, blinds, every action and amount, board, winners) | DB | 500 hands | Each failure categorised (recognition / event / state) | B |
| H2 | Hand | Wrong-but-trusted hands (marked complete but differs from truth) | **0** | Same comparison | DB + DF | 500 + 500 | Any occurrence blocks release until fixed | B |
| H3 | Hand | Unreliable hands correctly marked | 100% of non-exact hands | Every non-exact hand must carry `unreliable` + issue | DB + DF | 500 + 500 | — | B |
| H4 | Hand | Injected missing events detected (flagged or rule-inferred correctly) | 100% | Compare issues to injection log | DF | 500 injections | Silent acceptance is a P0 bug | B |
| H5 | Hand | Injected incorrect events detected as contradictions | ≥ 99% | Same | DF | 500 injections | — | B |
| H6 | Hand | State invariants in complete hands (chip conservation, legal order, pot reconciles) | 0 violations | Property checker over all hands | DB | all | Blocks release | B |
| M1 | Maths | Evaluator correctness | 100% | Exhaustive 2,598,960 five-card hands (known category counts) + 10⁶ random 7-card cross-checks vs an independent evaluator | DM | exhaustive | Blocks | C |
| M2 | Maths | Exact equity matches references | 100% (bit-exact counts) | Enumerated vs reference | DM | 1,000 spots | Blocks | C |
| M3 | Maths | Monte Carlo within 3 SE of exact | ≥ 99% of spots | Seeded MC vs exact | DM | 1,000 spots | Investigate RNG / sampling bias | C |
| M4 | Maths | EV formulas match hand-computed fixtures | 100% | Unit fixtures per branch | DM | ≥ 30 fixtures | Blocks | C |
| M5 | Analysis | Recommendations given with missing required inputs | **0** | Mask hero cards / stacks / board / aggressor in DB decisions | DB (masked) | 500 decisions | Blocks | C |
| M6 | Analysis | Reproducibility (same seed → same output) | 100% | Run twice, diff | DB | 200 decisions | Blocks | C |
| M7 | Strategy | Benchmark against an independent reference solver | Quantitative threshold to be defined **before** advanced strategy work starts | Same game assumptions on both sides: opponent ranges, stacks, rake, permitted bet sizes | DM (solver spots) | TBD | Blocks any GTO-related claim | C |
| M8 | Strategy | Recommended actions legal in the validated game state | 100% | Legality checker over every recommendation | DB | all decisions | Blocks | C |
| M9 | Strategy | Every recommendation labelled as exact maths, estimated probability, heuristic strategy, or solver-derived strategy | 100% | Schema check over every recommendation | DB | all decisions | Blocks | C |
| M10 | Strategy | Range sensitivity: effect of opponent-range changes on equity, EV and preferred action is measured and reported | Quantitative threshold to be defined **before** advanced strategy work starts | Perturb ranges per spot, record deltas and action flips | DM | TBD | Report; flag fragile recommendations | C |
| L1 | Latency | Offline processing speed | ≥ 2× real time at 10 fps | Wall clock on an M-series Mac, reported with model | DB | 60 min of video | Profile; reduce ROI work | — (B target) |
| L2 | Latency | Simulator streaming decision latency | ≤ 500 ms p95 (desired). Initial experimental thin slice: ≤ 2 s p95; optimisation to 500 ms required before Release C | Timestamp observation → analysis shown | DB (stream) | 500 decisions | — | C |
| L3 | Resources | CPU while recording | < 15% of one P-core (optimisation target until real capture benchmarks set a budget) | Instruments / `top` sampling | DS | 60 min | Lower fps/resolution, hardware encoding | A |
| L4 | Resources | Memory while processing | < 1.5 GB RSS; RSS growth after warm-up below a threshold to be defined from the first soak measurements (not literal zero fluctuation) | RSS sampled every 30 s | DS | 4 h | Leak hunt | B |
| L5 | Stability | Soak: record + process | 0 crashes, < 0.5% dropped frames | 4 h run | DS | 1 run | Blocks | B |

Frame-level accuracy (F) and hand-level accuracy (H) are deliberately different: a 99.9% per-card rate still loses whole hands if events are wrong. **H2 is the most important number.** Abstaining is always allowed; being silently wrong never is.

## 2a. Owner amendments (2026-12-08)

All 26 original targets are approved as the initial quality framework, with these amendments. Where they conflict with §1–§2, these win.

**Computer vision (F1–F6 kept)**
- Report rank accuracy and suit accuracy separately (F1 is split into F1-rank, F1-suit, plus the combined figure).
- Report pot, stack and bet accuracy separately (F3 is split into F3-pot, F3-stack, F3-bet).
- Report card recognition **coverage** (share of card instances given a non-abstained answer) next to conditional accuracy.
- Repeated adjacent frames must not inflate accuracy: count each distinct visual state once (dedupe identical or near-identical consecutive frames for the same field value), and report the number of distinct states.
- Split development, calibration and held-out data at the **hand or recording level**, never at the frame level.
- Datasets must cover diverse card combinations, numeric values, visual transitions (deals, chip animations, highlights) and table states.
- Minimum sample sizes must be achievable from the datasets as specified; each dataset spec states how many distinct samples it yields.
- Confidence intervals account for correlated observations where appropriate (for example cluster bootstrap by hand or recording), not only the per-observation Wilson interval.
- **Simulator accuracy is never presented as accuracy on a real poker client.**

**Events and hands**
- E1–E3 and H1–H6 approved. H2, H3, H4 and H6 are strict release gates.
- Zero observed failures is reported with its upper bound (for example rule of three), never as a guarantee of zero future failures.
- Unknown or contradictory observations stay explicitly unknown. Game states are never silently repaired by inventing events.

**Maths and strategy**
- M1–M6 approved; M7–M10 added (table above). Quantitative acceptance criteria for M7 and M10 are defined before advanced strategy is implemented. No GTO-correctness claim without independent validation.

**Performance**
- L1 and L5 approved. L2, L3, L4 as amended in the table.
- Every benchmark report states: hardware model and chip, macOS version, capture resolution, frame rate, encoder settings (codec, bitrate, keyframe interval) and the workload.

## 2b. Card recognition dataset and scoring rules (2026-12-09)

**Dataset `cards-v1`** (`~/Movies/PokerVision/datasets/cards-v1`, made by `pnpm cards:record-dataset`). Every item is a real PokerVision recording of the simulator window, made through the app's capture code, plus that run's ground truth.

| Split | Recordings | Hands | Used for |
|---|---|---|---|
| templates | seeds 101–103 | 45 | Building glyph templates only |
| calibration | seeds 201–203 | 45 | Setting rejection thresholds only |
| heldout | seeds 301–320 | 400 | Final measurement only. Never used for templates, thresholds, fixtures or debugging changes |

The splits are separated by recording, and therefore by hand.

Coverage options:
- hero seat rotated across all six seats;
- varied stacks;
- 250 ms card fade-in (visual transitions);
- occluders over cards: 35% of states in calibration and held-out, 10% in templates. Some occluders cover the rank/suit index (unreadable by design); others cover only the lower part (readable).

**Unit of measurement: a card instance.** One region (board slot or hole card) over consecutive visual states with the same truth and near-identical pixels. A card lying still on the table for ten states counts once. Each new pixel appearance counts again: every fade step, or an occluder appearing. An instance takes the worst outcome of its frames. A visual state is judged at the middle of the time it stays on screen.

**Categories**
- *readable*: a face-up card whose index is not covered.
  - F1: accuracy of the answers given.
  - F2: share declined.
- *masked*: the index is covered. F4: the answer must be unknown.
- *faceDown*, *empty*: any identity given is a false positive.
- *transition*: within 120 ms before or 40 ms after a state change, or while a card fades in. An identity that matches neither neighbouring state is a false positive. Declining is always allowed.

**Statistics:**
- Wilson 95% intervals;
- a percentile bootstrap over hands (clusters), 2,000 resamples;
- zero failures reported with their upper bound, never as a guarantee.


1. **Deterministic unit tests:** `pnpm test`. Must stay green.
2. **Dataset tests:** `pnpm test:dataset`. Real recording. Fails loudly if missing. The 7 known failures are described in [MILESTONES.md](MILESTONES.md).
3. **Screen tests:** `pnpm test:screen`. Need Screen Recording permission.
4. **Recogniser benchmarks:** `pnpm score` (Release A) gives per-field confusion matrices.
5. **Scenario replay:** DF streams into the state machine.
6. **End to end:** recording → SQLite hands → scored vs truth.
7. **Property tests:** pots and replay invariants.
8. **Regression:** every misread frame or wrong event becomes a fixture.
9. **Performance / soak:** L1–L5.

## 4. Hygiene rules (enforced since Phase 0)
- Tests never write into `fixtures/`. Use `debugOutputPath()` (temp dir).
- Fixture paths resolve relative to the test file.
- Every package has `test` and `typecheck` scripts and its own `tsconfig.json`.
- Tests that loop over frames must assert that frames were received (no vacuous passes).
- Monte Carlo tests use fixed seeds (pending C1; the engine RNG is not seedable yet).
- Large media and third-party footage stay out of git.

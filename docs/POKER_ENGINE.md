# Poker Engine

## 1. Audit summary

| Capability | Current state | Kind of result | Gap |
|---|---|---|---|
| Hand evaluation | Correct (tests); object-based, all 21 subsets | Exact | 10–100× slower than a lookup evaluator. Fine for correctness, a bottleneck for equity |
| Heads-up equity vs hand | Monte Carlo, `Math.random`, full reshuffle per iteration (`equity/simulation.ts`) | MC, **unseeded, no error estimate** | Add seed, standard error, partial Fisher-Yates; **exact enumeration** when ≤ 2 board cards remain (≤ 990 runouts heads-up) |
| Equity vs range | Loop of per-combo MC (`range-equity.ts`) | MC | Weighted sampling of combos instead of a fixed count per combo; card removal is already handled |
| Multiway equity | None | — | Needed for multiway pots (exact on the river, MC otherwise) |
| Pot odds | `pot-odds.ts` | Exact | Fine |
| Call EV | `ev.ts`: `eq·pot − (1−eq)·call` | Exact *given* equity; ignores future streets | Label as "immediate showdown EV" |
| Bet / raise EV | `bet-ev.ts`, `raise-ev.ts`: fold-prob × pot + call branch | Heuristic | Fold probability is a constant; uses the full range, not the calling range; no re-raise branch |
| Check / fold | `analyze-check.ts`, `analyze-fold.ts` return EV 0 | **Mock** | Check EV should be equity realisation of the current pot (at minimum `eq·pot` heads-up at showdown) |
| Effective stack, SPR | Not exposed | — | Trivial; add |
| Ranges | Parser and combos work; range comes from the CLI flag | Input | Needs position/action-based default ranges |
| Opponent model | Hand-tuned weights from action history | Heuristic | Keep simple for MVP; label as heuristic |
| Action comparison / recommendation | None: grades only the action taken | — | Core MVP feature |
| Multiway decisions | Uses `opponents[0]` only | Wrong | Report `insufficient_information`, or use multiway equity with a heuristic flag |
| Preflop strategy | None | — | MVP: published open/defend charts as *reference ranges*, clearly labelled as not solver-derived |
| GTO | None | — | Never claim without solver validation |

## 2. MVP analysis model (what the engine will promise)

For a hero decision with complete state:

1. **Legal actions and sizes:**
   - fold / check / call;
   - bet / raise at {33%, 50%, 75%, 100% pot, all-in}, clamped to the legal min/max.
2. **Villain range** for the single aggressor or caller:
   - preflop: position-based reference ranges;
   - postflop: narrowed by observed actions through the existing `range-narrowing` weights.
   - Always shown and editable in the UI.
3. **Equity:**
   - exact when the enumeration is ≤ 10⁵ runouts × combos;
   - otherwise seeded Monte Carlo until the standard error is ≤ 0.5 percentage points or the time budget runs out.
4. **EV per option (single-street model):**
   - fold = 0;
   - call = immediate showdown EV;
   - check = `eq·pot` (assumption: checks through);
   - bet/raise = `f·pot + (1−f)·(eq_call·(pot+2b) − b)`, where `f` is a heuristic fold frequency derived from range vs bet size and `eq_call` is equity against the continuing part of the range.
5. **Recommendation:** the option with the highest EV. If its lead over the next option is smaller than the combined uncertainty, mark it "close" and lower the confidence.
6. **Output kinds:**
   - `exact` (pot odds, SPR, exact equity);
   - `monte_carlo` (with SE, samples, seed);
   - `heuristic` (bet/raise EV, fold frequency, ranges).
7. **Insufficient information** if any of these is unknown: hero cards, the board for the street, contributions, effective stack, or the aggressor's identity.

All assumptions are listed in the output. The text explanation is generated from templates over these numbers, not by an LLM.

## 3. Validation plan
- Evaluator: exhaustive check on all 2,598,960 five-card hands (category counts are known constants) and a random 7-card cross-check against a second, independent evaluator.
- Equity: exact enumeration vs published heads-up matchups (e.g. AA vs KK preflop), and MC convergence within 3 SE of the exact value on 1,000 random spots.
- Pots: property-based tests (chips conserved, side-pot eligibility) on random all-in sequences.
- EV formulas: hand-computed fixtures for each branch.
- Reproducibility: same seed → identical output.

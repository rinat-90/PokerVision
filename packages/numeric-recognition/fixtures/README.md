Whole frames cut from real PokerVision recordings of the simulator (template
split only, `~/Movies/PokerVision/datasets/numbers-v1/templates`), stored as
gzipped raw RGB with a JSON header. `expected` maps each field to the amount
text, "unknown" (covered, or not an amount such as "All-in") or "empty". These
values were taken from the simulator's record of the frame when the fixtures
were cut (`packages/sim-evaluation/src/cut-number-fixtures.ts`); the
recognition code itself never reads that record. Held-out recordings are never
used for fixtures.

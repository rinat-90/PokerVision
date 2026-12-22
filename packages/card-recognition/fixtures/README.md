Card regions cut from real PokerVision recordings of the simulator (template
split, `~/Movies/PokerVision/datasets/cards-v1/templates`), stored as gzipped
raw RGB with a JSON header. The expected values in the JSON were taken from
the simulator's record of the frame when the fixtures were cut; the
recognition code itself never reads that record. Held-out recordings are never
used for fixtures.

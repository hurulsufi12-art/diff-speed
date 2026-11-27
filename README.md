# diff-speed — a faster drop-in for makefun-diff 1.0.0

[![diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/hurulsufi12-art/diff-speed/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/hurulsufi12-art/diff-speed/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

Entry for the [make.fun bounty **diff-speed-01-run-20261126**](https://make.fun/bounty/diff-speed-01-run-20261126):
diff two texts faster. `solve.js` returns, for every case's `{ old, new }`, exactly the
patch [makefun-diff 1.0.0](https://make.fun) returns — same edit script, same patch
format — but faster.

## How it is faster

Same algorithm, faster representation (no different script, so the gate still passes):

- **Line interning:** each text's lines are interned once (`Map<string, id>`) into
  `Uint32Array`s, so every line comparison inside the search is a single integer
  comparison instead of a string comparison.
- **Typed-array Myers search:** the greedy search keeps one `Int32Array` snapshot of
  V per edit depth — no object allocated per (d, k) pair, unlike the reference, which
  builds a path object per step.
- **Backtracking through snapshots:** the edit script is recovered from the stored V
  snapshots with the same validity and tie-break rules as the forward search
  (deletion wins a tie against insertion; no edge-diagonal pruning), so the script is
  bit-identical to makefun-diff's.
- **Cheap rendering:** the patch is rendered from the interned line strings with one
  `join`, and identical texts short-circuit to the header alone.

No state is kept between cases: every `run()` builds its structures fresh.
Dependency-free, Node builtins only, no network.

## Layout

- `solve.js` — the entry: `run(input)` returns makefun-diff's patch as a string.
- `main.ts` — the driver: reads `/input/cases.json`, answers each case with `run`,
  writes `/output/answers.json`. Turns V8 incremental marking off first, as the
  house baseline does.
- `package.json` — `{"type": "module"}` so `solve.js` loads as an ES module.
- `LICENSE` — MIT.

## Verification (practice set, local)

- Kit scorer: **4/4 cases identical** (`passed=1`).
- Synthetic tests vs the baseline oracle: **2,700 cases pass** on the final code
  (builder's run: 70 explicit edge cases + seeded fuzz, small-alphabet ties and
  generator-like cases with block moves); coordinator re-run: **2,070/2,070 pass**
  (`node tests/run-tests.mjs --fuzz 1000 --big 1000`; 390 pass with no flags).
  Covered: identical/empty texts, no trailing newline, CRLF, bare endings, hunk
  merging, duplicate runs, block moves.
- Timing (same machine and process, median CPU time over 7 alternating rounds of
  the 4 practice cases, Node v24.22.1): entry **450.9 ms** per round vs house
  baseline **1,317.6 ms** — **2.92× faster** (per case: 112.7 ms vs 329.4 ms).
  Local numbers only; the board's cpu_us will differ.

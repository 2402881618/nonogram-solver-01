[![make.fun](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![Rank](https://make.fun/badge/nonogram-solver-01-run-20261202/2402881618/nonogram-solver-01/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![Reward](https://make.fun/badge/nonogram-solver-01-run-20261202/2402881618/nonogram-solver-01/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

# Nonogram solver

A nonogram (paint-by-numbers) solver in a single TypeScript file
(`main.ts`, Node 22, standard library only) for make.fun's
"Build the best nonogram solver" bounty. One run answers all 10
puzzles of a set, writing `/output/<id>/solution.txt` for each.

## How it works

- **Exact line solving.** For one row or column, a forward/backward
  dynamic program over the block clues works out which cells every
  placement consistent with the known cells agrees on. Cells forced
  filled or forced empty are written; a line with no consistent
  placement is a contradiction.
- **Propagation.** Line solving repeats over dirty rows and columns
  until nothing moves (a fixed point). Propagation is incremental:
  only lines touched by the last change are revisited.
- **Probing.** At the root, every unknown cell is tried both ways
  (with propagation). A value that contradicts is ruled out; cells
  both trials agree on are set. A probing pass that settles almost
  nothing stops early, so puzzles where probing does not pay do not
  burn the budget.
- **Search.** When propagation and probing stall, depth-first search
  branches on the most constrained line (fewest consistent
  placements): a line with only a few placements is branched
  placement by placement, otherwise a single cell of that line is
  tried filled, then empty.
- **Determinism.** The search is bounded by fixed node and probe-trial
  budgets, never by the wall clock, so two runs on the same set answer
  byte for byte the same. If a budget runs out, the puzzle is answered
  with the grid line solving reached (unknown cells written empty),
  which is at least in the required format.

## Practice results (kit's `grade-local`, `--driver process`)

| instance | size | result |
|----------|------|--------|
| i001 | 22×17 | solved |
| i002 | 23×20 | solved |
| i003 | 30×24 | solved |
| i004 | 26×21 | solved |
| i005 | 44×43 | solved |
| i006 | 49×40 | solved |
| i007 | 61×66 | not solved |
| i008 | 60×67 | not solved |
| i009 | 65×69 | not solved |
| i010 | 65×68 | not solved |

Practice score **600,000** (6 of 10 puzzles), against the house
baseline line-guess's **200,000** (2 of 10). Whole-set wall time
about 8 s of the 60 s budget.

## Run

```sh
node main.ts
```

Reads `/input/<id>/puzzle.txt`, writes `/output/<id>/solution.txt`.
`MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` override the directories,
as in the kit's starter.

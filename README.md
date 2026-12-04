[![make.fun bounty](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/dyqdiandian-create/nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/dyqdiandian-create/nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

Entry for the make.fun bounty [Build the best nonogram solver](https://make.fun/bounty/nonogram-solver-01-run-20261202).

# Nonogram Solver

A deterministic nonogram (paint-by-numbers) solver in a single `main.ts` (Node 22, no dependencies).

- Exact line solving via DP over block placements (forward/backward reachability), driven to a fixpoint by queue-based row/column propagation.
- Probing on small/medium puzzles: a cell whose trial value contradicts under propagation is fixed to the other value.
- Backtracking search that branches on the line with the fewest legal placements, falling back to most-constrained-cell branching; all budgets are counted in search steps, never wall-clock time, so repeated runs are byte-identical.
- Reads `/input/<id>/puzzle.txt` (or `$MAKEFUN_INPUT_DIR`), writes `/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`) for every instance in one run.

Local practice result: 6/10 puzzles solved in ~12 s total (house baseline solves 2/10); all 10 answered in valid format.

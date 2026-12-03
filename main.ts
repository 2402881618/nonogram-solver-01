// Nonogram solver for make.fun's nonogram-solver-01-run-20261202.
//
// Approach, written from scratch:
//   1. Exact line solving: for one row or column, a forward/backward dynamic
//      program over the block clues works out which cells every placement
//      consistent with the known cells agrees on. Cells forced filled or
//      forced empty are written; a line with no consistent placement is a
//      contradiction.
//   2. Propagation: line solving is repeated over dirty rows and columns
//      until nothing moves (a fixed point).
//   3. Search: when propagation stalls, branch on the most constrained line
//      (fewest consistent placements). A line with only a few placements is
//      branched placement by placement; otherwise a single cell of that line
//      is tried filled, then empty. Depth-first, with propagation at every
//      node, until a grid satisfies every clue.
//   4. Determinism: the search is bounded by a fixed node budget, never by
//      the wall clock, so two runs on the same set answer byte for byte the
//      same. If the budget runs out, the puzzle is answered with the grid
//      line solving reached (unknown cells written empty), which is at least
//      in the required format.
//
// Run: node main.ts (Node 22; reads /input/<id>/puzzle.txt, writes
// /output/<id>/solution.txt). MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR
// override the directories, as in the kit's starter.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

type Clue = number[];

interface Puzzle {
  width: number;
  height: number;
  rows: Clue[];
  cols: Clue[];
}

function parseClue(text: string): Clue {
  const t = text.trim();
  if (t === '' || t === '0') return [];
  return t.split(/\s+/).map(Number);
}

function parsePuzzle(text: string): Puzzle {
  const lines = text.split('\n').filter((l) => l.length > 0);
  const [width, height] = lines[0].split(/\s+/).map(Number);
  const rows: Clue[] = [];
  const cols: Clue[] = [];
  for (let y = 0; y < height; y++) rows.push(parseClue(lines[1 + y]));
  for (let x = 0; x < width; x++) cols.push(parseClue(lines[1 + height + x]));
  return { width, height, rows, cols };
}

/**
 * Exact line solver. Scratch buffers are reused across calls (solving is
 * strictly sequential), sized for the longest line / most blocks seen.
 *
 * solve(line, clue, out): writes the forced value of every cell into `out`
 * (UNKNOWN where placements disagree) and answers false when no placement
 * of the blocks fits the known cells.
 * count(line, clue, cap): how many placements fit, capped at `cap`.
 * enumerate(line, clue, limit): the placements (block start positions),
 * at most `limit` of them.
 */
class LineSolver {
  private preE = new Int32Array(0);
  private preF = new Int32Array(0);
  private fwd = new Uint8Array(0);
  private bwd = new Uint8Array(0);
  private cnt = new Float64Array(0);
  private canE = new Uint8Array(0);
  private fillMark = new Int32Array(0);

  private ensure(L: number, k: number): void {
    if (this.preE.length < L + 1) {
      this.preE = new Int32Array(L + 1);
      this.preF = new Int32Array(L + 1);
      this.canE = new Uint8Array(L);
      this.fillMark = new Int32Array(L + 1);
    }
    if (this.fwd.length < (k + 1) * (L + 1)) this.fwd = new Uint8Array((k + 1) * (L + 1));
    if (this.bwd.length < (k + 1) * (L + 2)) this.bwd = new Uint8Array((k + 1) * (L + 2));
    if (this.cnt.length < (k + 1) * (L + 1)) this.cnt = new Float64Array((k + 1) * (L + 1));
  }

  solve(line: Int8Array, clue: Clue, out: Int8Array): boolean {
    const L = line.length;
    const k = clue.length;
    this.ensure(L, k);
    const preE = this.preE;
    const preF = this.preF;
    preE[0] = 0;
    preF[0] = 0;
    for (let i = 0; i < L; i++) {
      preE[i + 1] = preE[i] + (line[i] === EMPTY ? 1 : 0);
      preF[i + 1] = preF[i] + (line[i] === FILLED ? 1 : 0);
    }
    const noE = (a: number, b: number): boolean => preE[b] - preE[a] === 0;
    const noF = (a: number, b: number): boolean => preF[b] - preF[a] === 0;

    // fwd[j][i]: blocks 0..j-1 fit inside cells [0, i).
    const W1 = L + 1;
    const fwd = this.fwd;
    fwd.fill(0, 0, (k + 1) * W1);
    for (let i = 0; i <= L; i++) fwd[i] = noF(0, i) ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1];
      const base = j * W1;
      const prev = (j - 1) * W1;
      for (let i = 1; i <= L; i++) {
        let ok = 0;
        if (fwd[base + i - 1] === 1 && line[i - 1] !== FILLED) ok = 1;
        const s = i - len;
        if (ok === 0 && s >= 0 && noE(s, i)) {
          if (j === 1) {
            if (fwd[s] === 1) ok = 1;
          } else if (s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1) {
            ok = 1;
          }
        }
        fwd[base + i] = ok;
      }
    }
    if (fwd[k * W1 + L] !== 1) return false;

    // bwd[j][i]: blocks j..k-1 fit inside cells [i, L).
    const W2 = L + 2;
    const bwd = this.bwd;
    bwd.fill(0, 0, (k + 1) * W2);
    for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noF(i, L) ? 1 : 0;
    for (let j = k - 1; j >= 0; j--) {
      const len = clue[j];
      const base = j * W2;
      const next = (j + 1) * W2;
      for (let i = L - 1; i >= 0; i--) {
        let ok = 0;
        if (line[i] !== FILLED && bwd[base + i + 1] === 1) ok = 1;
        const e = i + len;
        if (ok === 0 && e <= L && noE(i, e)) {
          if (j === k - 1) {
            if (bwd[k * W2 + e] === 1) ok = 1;
          } else if (e < L && line[e] !== FILLED && bwd[next + e + 1] === 1) {
            ok = 1;
          }
        }
        bwd[base + i] = ok;
      }
    }

    // A cell can be empty when some split of the blocks leaves it out.
    const canE = this.canE;
    for (let c = 0; c < L; c++) {
      if (line[c] === FILLED) {
        canE[c] = 0;
        continue;
      }
      let e = 0;
      for (let j = 0; j <= k; j++) {
        if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) {
          e = 1;
          break;
        }
      }
      canE[c] = e;
    }

    // A cell can be filled when some block of some placement covers it.
    // fillMark is a difference array over the covered ranges.
    const fm = this.fillMark;
    fm.fill(0, 0, L + 1);
    for (let j = 0; j < k; j++) {
      const len = clue[j];
      const fbase = j * W1;
      const bbase = (j + 1) * W2;
      for (let s = 0; s + len <= L; s++) {
        if (!noE(s, s + len)) continue;
        const left =
          j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[fbase + s - 1] === 1;
        if (!left) continue;
        const e = s + len;
        const right =
          j === k - 1
            ? bwd[k * W2 + e] === 1
            : e < L && line[e] !== FILLED && bwd[bbase + e + 1] === 1;
        if (!right) continue;
        fm[s]++;
        fm[e]--;
      }
    }
    let run = 0;
    for (let c = 0; c < L; c++) {
      run += fm[c];
      const f = run > 0;
      const e = canE[c] === 1;
      if (!f && !e) return false;
      out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
    }
    return true;
  }

  count(line: Int8Array, clue: Clue, cap: number): number {
    const L = line.length;
    const k = clue.length;
    this.ensure(L, k);
    const preE = this.preE;
    const preF = this.preF;
    preE[0] = 0;
    preF[0] = 0;
    for (let i = 0; i < L; i++) {
      preE[i + 1] = preE[i] + (line[i] === EMPTY ? 1 : 0);
      preF[i + 1] = preF[i] + (line[i] === FILLED ? 1 : 0);
    }
    const noE = (a: number, b: number): boolean => preE[b] - preE[a] === 0;
    const noF = (a: number, b: number): boolean => preF[b] - preF[a] === 0;
    const W1 = L + 1;
    const cnt = this.cnt;
    cnt.fill(0, 0, (k + 1) * W1);
    for (let i = 0; i <= L; i++) cnt[i] = noF(0, i) ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1];
      const base = j * W1;
      const prev = (j - 1) * W1;
      for (let i = 1; i <= L; i++) {
        let v = 0;
        if (line[i - 1] !== FILLED) v += cnt[base + i - 1];
        const s = i - len;
        if (s >= 0 && noE(s, i)) {
          if (j === 1) v += cnt[s];
          else if (s >= 1 && line[s - 1] !== FILLED) v += cnt[prev + s - 1];
        }
        cnt[base + i] = v > cap ? cap : v;
      }
    }
    return cnt[k * W1 + L];
  }

  enumerate(line: Int8Array, clue: Clue, limit: number): number[][] {
    const L = line.length;
    const k = clue.length;
    const out: number[][] = [];
    const starts = new Array<number>(k).fill(0);
    const rec = (j: number, pos: number): void => {
      if (out.length >= limit) return;
      if (j === k) {
        for (let i = pos; i < L; i++) if (line[i] === FILLED) return;
        out.push(starts.slice());
        return;
      }
      const len = clue[j];
      let rest = 0;
      for (let t = j; t < k; t++) rest += clue[t] + (t > j ? 1 : 0);
      const latest = L - rest;
      for (let s = pos; s <= latest; s++) {
        if (out.length >= limit) return;
        let ok = true;
        for (let i = pos; i < s; i++) {
          if (line[i] === FILLED) {
            ok = false;
            break;
          }
        }
        if (!ok) break;
        for (let i = s; i < s + len; i++) {
          if (line[i] === EMPTY) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        if (j < k - 1 && line[s + len] === FILLED) continue;
        starts[j] = s;
        rec(j + 1, s + len + 1);
      }
    };
    rec(0, 0);
    return out;
  }
}

/** One puzzle's solver: propagation, probing and depth-first search. */
class Solver {
  private readonly W: number;
  private readonly H: number;
  private readonly rows: Clue[];
  private readonly cols: Clue[];
  private readonly kit = new LineSolver();
  private readonly rowBuf: Int8Array;
  private readonly rowOut: Int8Array;
  private readonly colBuf: Int8Array;
  private readonly colOut: Int8Array;
  private nodes = 0;
  private trials = 0;
  private readonly nodeLimit: number;
  private readonly trialLimit: number;
  private overBudget = false;

  constructor(puzzle: Puzzle, nodeLimit: number, trialLimit: number) {
    this.W = puzzle.width;
    this.H = puzzle.height;
    this.rows = puzzle.rows;
    this.cols = puzzle.cols;
    this.nodeLimit = nodeLimit;
    this.trialLimit = trialLimit;
    this.rowBuf = new Int8Array(this.W);
    this.rowOut = new Int8Array(this.W);
    this.colBuf = new Int8Array(this.H);
    this.colOut = new Int8Array(this.H);
  }

  get nodeCount(): number {
    return this.nodes;
  }

  get trialCount(): number {
    return this.trials;
  }

  get budgetExceeded(): boolean {
    return this.overBudget;
  }

  /** The clues of one solved line, for the final check. */
  private static lineClue(cells: Int8Array): Clue {
    const out: Clue = [];
    let run = 0;
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] === FILLED) run++;
      else if (run > 0) {
        out.push(run);
        run = 0;
      }
    }
    if (run > 0) out.push(run);
    return out;
  }

  private static sameClue(a: Clue, b: Clue): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  private verify(grid: Int8Array): boolean {
    for (let y = 0; y < this.H; y++) {
      const row = grid.subarray(y * this.W, (y + 1) * this.W);
      if (!Solver.sameClue(Solver.lineClue(row), this.rows[y])) return false;
    }
    for (let x = 0; x < this.W; x++) {
      for (let y = 0; y < this.H; y++) this.colBuf[y] = grid[y * this.W + x];
      if (!Solver.sameClue(Solver.lineClue(this.colBuf), this.cols[x])) return false;
    }
    return true;
  }

  /**
   * Line solving to a fixed point. `rowDirty` / `colDirty` seed the lines
   * to revisit (null means every line: the first pass over a fresh grid).
   * Returns 1 solved, 0 stuck with unknown cells left, -1 contradiction.
   * A dirty line that is already full is checked against its clue, so a
   * branch that completes a line inconsistently is caught at once.
   */
  propagate(
    grid: Int8Array,
    rowDirty: Uint8Array | null,
    colDirty: Uint8Array | null,
  ): number {
    const { W, H } = this;
    const rd = rowDirty ?? new Uint8Array(H).fill(1);
    const cd = colDirty ?? new Uint8Array(W).fill(1);
    for (;;) {
      let changed = false;
      for (let y = 0; y < H; y++) {
        if (!rd[y]) continue;
        rd[y] = 0;
        let unk = 0;
        for (let x = 0; x < W; x++) {
          const v = grid[y * W + x];
          this.rowBuf[x] = v;
          if (v === UNKNOWN) unk++;
        }
        if (unk === 0) {
          if (!Solver.sameClue(Solver.lineClue(this.rowBuf), this.rows[y])) return -1;
          continue;
        }
        if (!this.kit.solve(this.rowBuf, this.rows[y], this.rowOut)) return -1;
        for (let x = 0; x < W; x++) {
          if (this.rowOut[x] !== this.rowBuf[x]) {
            grid[y * W + x] = this.rowOut[x];
            cd[x] = 1;
            changed = true;
          }
        }
      }
      for (let x = 0; x < W; x++) {
        if (!cd[x]) continue;
        cd[x] = 0;
        let unk = 0;
        for (let y = 0; y < H; y++) {
          const v = grid[y * W + x];
          this.colBuf[y] = v;
          if (v === UNKNOWN) unk++;
        }
        if (unk === 0) {
          if (!Solver.sameClue(Solver.lineClue(this.colBuf), this.cols[x])) return -1;
          continue;
        }
        if (!this.kit.solve(this.colBuf, this.cols[x], this.colOut)) return -1;
        for (let y = 0; y < H; y++) {
          if (this.colOut[y] !== this.colBuf[y]) {
            grid[y * W + x] = this.colOut[y];
            rd[y] = 1;
            changed = true;
          }
        }
      }
      if (!changed) break;
    }
    let unk = 0;
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) unk++;
    if (unk === 0) return this.verify(grid) ? 1 : -1;
    return 0;
  }

  /** One cell tried one way, on a copy, with incremental propagation. */
  private trial(
    grid: Int8Array,
    cell: number,
    value: number,
  ): { status: number; grid: Int8Array } {
    const g = grid.slice();
    g[cell] = value;
    const rd = new Uint8Array(this.H);
    const cd = new Uint8Array(this.W);
    rd[(cell / this.W) | 0] = 1;
    cd[cell % this.W] = 1;
    const status = this.propagate(g, rd, cd);
    return { status, grid: g };
  }

  /** Dirty flags for one cell's row and column. */
  private cellDirty(cell: number): { rd: Uint8Array; cd: Uint8Array } {
    const rd = new Uint8Array(this.H);
    const cd = new Uint8Array(this.W);
    rd[(cell / this.W) | 0] = 1;
    cd[cell % this.W] = 1;
    return { rd, cd };
  }

  /**
   * Probing: every unknown cell is tried both ways (with propagation). A
   * value that contradicts is ruled out; cells both trials agree on are
   * set. Repeats until a full pass moves nothing. Returns 1 solved,
   * 0 stuck (or trial budget spent), -1 contradiction. `maxTrials` caps
   * the trials this call may spend; the puzzle-wide trial budget is
   * enforced too, and spending it marks the solver over budget.
   */
  probe(grid: Int8Array, maxTrials: number): number {
    let spent = 0;
    for (;;) {
      let changed = false;
      let unkBefore = 0;
      for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) unkBefore++;
      for (let cell = 0; cell < grid.length; cell++) {
        if (grid[cell] !== UNKNOWN) continue;
        if (spent + 2 > maxTrials || this.trials + spent + 2 > this.trialLimit) {
          this.trials += spent;
          if (this.trials >= this.trialLimit) this.overBudget = true;
          return 0;
        }
        const a = this.trial(grid, cell, FILLED);
        spent++;
        if (a.status === 1) {
          this.trials += spent;
          grid.set(a.grid);
          return 1;
        }
        const b = this.trial(grid, cell, EMPTY);
        spent++;
        if (b.status === 1) {
          this.trials += spent;
          grid.set(b.grid);
          return 1;
        }
        if (a.status === -1 && b.status === -1) {
          this.trials += spent;
          return -1;
        }
        if (a.status === -1 || b.status === -1) {
          grid[cell] = a.status === -1 ? EMPTY : FILLED;
          const { rd, cd } = this.cellDirty(cell);
          const s = this.propagate(grid, rd, cd);
          if (s === 1) {
            this.trials += spent;
            return 1;
          }
          if (s === -1) {
            this.trials += spent;
            return -1;
          }
          changed = true;
          continue;
        }
        // Both trials consistent: keep what they agree on.
        let any = false;
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
            grid[i] = a.grid[i];
            any = true;
          }
        }
        if (any) {
          const s = this.propagate(grid, null, null);
          if (s === 1) {
            this.trials += spent;
            return 1;
          }
          if (s === -1) {
            this.trials += spent;
            return -1;
          }
          changed = true;
        }
      }
      this.trials += spent;
      spent = 0;
      if (this.trials >= this.trialLimit) {
        this.overBudget = true;
        return 0;
      }
      if (!changed) return 0;
      // A pass that settles almost nothing will not pay for another: the
      // trials after it see a nearly identical grid, and any cascade the
      // settled cells unlock already ran inside propagate. Stop probing
      // and let the search branch instead of burning trials here.
      let unkAfter = 0;
      for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) unkAfter++;
      if (unkBefore - unkAfter < Math.max(5, (unkBefore / 50) | 0)) return 0;
    }
  }

  /** The line to branch on: the fewest consistent placements wins. */
  private pickBranch(grid: Int8Array): {
    isRow: boolean;
    index: number;
    placements: number[][] | null;
    cell: number;
  } {
    const { W, H } = this;
    // First pass (cheap): unknown counts, to shortlist the most
    // constrained lines. Placement counting runs only on those: counting
    // every line at every node would dominate the search.
    const short: { isRow: boolean; index: number; unk: number; first: number }[] = [];
    const note = (isRow: boolean, index: number, unk: number, first: number): void => {
      if (unk === 0) return;
      short.push({ isRow, index, unk, first });
      short.sort((a, b) => a.unk - b.unk || (a.isRow === b.isRow ? a.index - b.index : a.isRow ? -1 : 1));
      if (short.length > 12) short.length = 12;
    };
    for (let y = 0; y < H; y++) {
      let unk = 0;
      let first = -1;
      for (let x = 0; x < W; x++) {
        if (grid[y * W + x] === UNKNOWN) {
          unk++;
          if (first < 0) first = y * W + x;
        }
      }
      note(true, y, unk, first);
    }
    for (let x = 0; x < W; x++) {
      let unk = 0;
      let first = -1;
      for (let y = 0; y < H; y++) {
        if (grid[y * W + x] === UNKNOWN) {
          unk++;
          if (first < 0) first = y * W + x;
        }
      }
      note(false, x, unk, first);
    }
    let bestIsRow = true;
    let bestIndex = 0;
    let bestCount = Infinity;
    let bestUnk = Infinity;
    let bestLine: Int8Array | null = null;
    let bestClue: Clue | null = null;
    let bestFirst = 0;
    for (const c of short) {
      const L = c.isRow ? W : H;
      const line = c.isRow ? this.rowBuf : this.colBuf;
      const clue = c.isRow ? this.rows[c.index] : this.cols[c.index];
      if (c.isRow) {
        for (let x = 0; x < W; x++) line[x] = grid[c.index * W + x];
      } else {
        for (let y = 0; y < H; y++) line[y] = grid[y * W + c.index];
      }
      const n = this.kit.count(line, clue, 129);
      if (n < bestCount || (n === bestCount && c.unk < bestUnk)) {
        bestCount = n;
        bestUnk = c.unk;
        bestIsRow = c.isRow;
        bestIndex = c.index;
        bestLine = line.slice(0, L);
        bestClue = clue;
        bestFirst = c.first;
      }
    }
    let placements: number[][] | null = null;
    if (bestCount <= 32 && bestLine !== null && bestClue !== null) {
      placements = this.kit.enumerate(bestLine, bestClue, 33);
    }
    return { isRow: bestIsRow, index: bestIndex, placements, cell: bestFirst };
  }

  private applyPlacement(grid: Int8Array, isRow: boolean, index: number, starts: number[]): void {
    const { W, H } = this;
    const clue = isRow ? this.rows[index] : this.cols[index];
    const L = isRow ? W : H;
    const line = new Int8Array(L).fill(EMPTY);
    for (let j = 0; j < clue.length; j++) {
      for (let i = 0; i < clue[j]; i++) line[starts[j] + i] = FILLED;
    }
    if (isRow) {
      for (let x = 0; x < W; x++) grid[index * W + x] = line[x];
    } else {
      for (let y = 0; y < H; y++) grid[y * W + index] = line[y];
    }
  }

  /** Depth-first search; `grid` holds the solution on success. */
  search(
    grid: Int8Array,
    rowDirty: Uint8Array | null,
    colDirty: Uint8Array | null,
    depth: number,
  ): boolean {
    if (this.overBudget) return false;
    if (++this.nodes > this.nodeLimit) {
      this.overBudget = true;
      return false;
    }
    const r = this.propagate(grid, rowDirty, colDirty);
    if (r === 1) return true;
    if (r === -1) return false;
    // Probing pays only on puzzles where single-cell trials actually
    // settle cells, and only near the root: deeper probes on the big
    // puzzles burn trials without settling anything, so probe here once
    // and let the search branch below.
    if (depth === 0) {
      const pr = this.probe(grid, 10 * this.W * this.H);
      if (pr === 1) return true;
      if (pr === -1) return false;
      if (this.overBudget) return false;
    }
    const pick = this.pickBranch(grid);
    if (pick.placements !== null) {
      for (const starts of pick.placements) {
        const g2 = grid.slice();
        this.applyPlacement(g2, pick.isRow, pick.index, starts);
        const rd = new Uint8Array(this.H);
        const cd = new Uint8Array(this.W);
        if (pick.isRow) {
          rd[pick.index] = 1;
          cd.fill(1);
        } else {
          rd.fill(1);
          cd[pick.index] = 1;
        }
        if (this.search(g2, rd, cd, depth + 1)) {
          grid.set(g2);
          return true;
        }
        if (this.overBudget) return false;
      }
      return false;
    }
    for (const v of [FILLED, EMPTY]) {
      const g2 = grid.slice();
      g2[pick.cell] = v;
      const { rd, cd } = this.cellDirty(pick.cell);
      if (this.search(g2, rd, cd, depth + 1)) {
        grid.set(g2);
        return true;
      }
      if (this.overBudget) return false;
    }
    return false;
  }

  /**
   * Solve one puzzle. Returns the grid (solution when `solved`) and whether
   * it satisfies every clue.
   */
  solvePuzzle(): { grid: Int8Array; solved: boolean } {
    const grid = new Int8Array(this.W * this.H);
    const solved = this.search(grid, null, null, 0);
    if (!solved) {
      // Fallback: the grid line solving reached from scratch, unknowns as
      // empty, so the answer is at least in the required format.
      const g2 = new Int8Array(this.W * this.H);
      this.propagate(g2, null, null);
      return { grid: g2, solved: false };
    }
    return { grid, solved: true };
  }
}

function gridText(grid: Int8Array, width: number, height: number): string {
  const lines: string[] = [];
  for (let y = 0; y < height; y++) {
    let s = '';
    for (let x = 0; x < width; x++) s += grid[y * width + x] === FILLED ? '#' : '.';
    lines.push(s);
  }
  return lines.join('\n') + '\n';
}

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

for (const id of readdirSync(INPUT).sort()) {
  const puzzle = parsePuzzle(readFileSync(join(INPUT, id, 'puzzle.txt'), 'utf8'));
  // Work budgets scale with puzzle size and are counted in search nodes
  // and probe trials, never in wall-clock time, so two runs agree exactly.
  // They are set so the whole set stays far inside the 60 s wall on one
  // CPU while leaving room for a harder final set.
  const cells = puzzle.width * puzzle.height;
  // Solvable puzzles here need only a handful of nodes; the cap only
  // bounds wasted work on puzzles the search cannot finish, so it is
  // small for the big grids where a node costs most.
  const nodeLimit = cells > 3000 ? 300 : 800;
  const trialLimit = 30000 + 10 * cells;
  const solver = new Solver(puzzle, nodeLimit, trialLimit);
  const { grid, solved } = solver.solvePuzzle();
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'solution.txt'), gridText(grid, puzzle.width, puzzle.height));
  console.error(`${id}: ${puzzle.width}x${puzzle.height} nodes=${solver.nodeCount} trials=${solver.trialCount} solved=${solved} budgetExceeded=${solver.budgetExceeded}`);
}

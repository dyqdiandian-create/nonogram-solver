// Nonogram solver: exact line solving (DP over block placements) + constraint
// propagation + probing + deterministic backtracking search.
// Deterministic: budgets are counted in search nodes / probe steps, never time.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0, FILLED = 1, EMPTY = -1;

// ---------- line solver ----------
// Given line cells (Int8Array view copied into `line`), and clue blocks,
// returns: -1 contradiction, 0 no change, 1 changed; writes deductions into line.
const _badFill = new Int32Array(256);
const _badEmpty = new Int32Array(256);
const _L = new Uint8Array(256 * 256);
const _C = new Uint8Array(256 * 256);
const _diff = new Int32Array(256);
function solveLine(line: Int8Array, clue: number[]): number {
  const n = line.length;
  const m = clue.length;
  // fast path: fully-known line, just validate its runs against the clue
  let unknowns = 0;
  for (let i = 0; i < n; i++) if (line[i] === UNKNOWN) unknowns++;
  if (unknowns === 0) {
    let k = 0, run = 0;
    for (let i = 0; i <= n; i++) {
      if (i < n && line[i] === FILLED) run++;
      else if (run > 0) { if (k >= m || clue[k] !== run) return -1; k++; run = 0; }
    }
    return k === m ? 0 : -1;
  }
  const badFill = _badFill, badEmpty = _badEmpty;
  for (let i = 0; i < n; i++) {
    badFill[i + 1] = badFill[i] + (line[i] === EMPTY ? 1 : 0);
    badEmpty[i + 1] = badEmpty[i] + (line[i] === FILLED ? 1 : 0);
  }
  const canFill = (a: number, b: number) => badFill[b] - badFill[a] === 0;
  const canEmpty = (a: number, b: number) => badEmpty[b] - badEmpty[a] === 0;

  // L[k][i]: first k blocks placeable within [0,i)
  // C[k][i]: blocks k..m-1 placeable within [i,n)
  const W = n + 1;
  const L = _L, C = _C;
  for (let i = 0; i <= n; i++) L[i] = canEmpty(0, i) ? 1 : 0; // k=0
  for (let k = 1; k <= m; k++) {
    const len = clue[k - 1];
    for (let i = 0; i <= n; i++) {
      let ok = 0;
      if (i > 0 && L[k * W + i - 1] && line[i - 1] !== FILLED) ok = 1; // cell i-1 empty, same k blocks in [0,i-1)
      if (!ok && i >= len && canFill(i - len, i)) {
        const s = i - len;
        if (s === 0) { if (k === 1) ok = 1; }
        else if (line[s - 1] !== FILLED && L[(k - 1) * W + (s - 1)]) ok = 1;
      }
      L[k * W + i] = ok;
    }
  }
  for (let i = 0; i <= n; i++) C[m * W + i] = canEmpty(i, n) ? 1 : 0;
  for (let k = m - 1; k >= 0; k--) {
    const len = clue[k];
    for (let i = n; i >= 0; i--) {
      let ok = 0;
      if (i < n && C[k * W + i + 1] && line[i] !== FILLED) ok = 1; // cell i empty
      if (!ok && i + len <= n && canFill(i, i + len)) {
        const e = i + len;
        if (e === n) { if (k === m - 1) ok = 1; }
        else if (line[e] !== FILLED && C[(k + 1) * W + (e + 1)]) ok = 1;
      }
      C[k * W + i] = ok;
    }
  }
  if (!L[m * W + n]) return -1;

  // Mark cells coverable by some valid placement via a diff array: O(m*n + n).
  const diff = _diff; diff.fill(0, 0, n + 1);
  for (let k = 0; k < m; k++) {
    const len = clue[k];
    for (let s = 0; s + len <= n; s++) {
      if (!canFill(s, s + len)) continue;
      const pre = s === 0 ? k === 0 : (line[s - 1] !== FILLED && L[k * W + (s - 1)] === 1);
      if (!pre) continue;
      const e = s + len;
      const suf = e === n ? k === m - 1 : (line[e] !== FILLED && C[(k + 1) * W + (e + 1)] === 1);
      if (suf) { diff[s]++; diff[e]--; }
    }
  }
  let changed = 0, cover = 0;
  for (let c = 0; c < n; c++) {
    cover += diff[c];
    if (line[c] !== UNKNOWN) continue;
    const fillPoss = cover > 0;
    let emptyPoss = false;
    for (let k = 0; k <= m; k++) {
      if (L[k * W + c] && C[k * W + (c + 1)]) { emptyPoss = true; break; }
    }
    if (!fillPoss && !emptyPoss) return -1;
    if (fillPoss && !emptyPoss) { line[c] = FILLED; changed = 1; }
    else if (!fillPoss && emptyPoss) { line[c] = EMPTY; changed = 1; }
  }
  return changed;
}

// ---------- puzzle ----------
interface Puzzle { w: number; h: number; rows: number[][]; cols: number[][]; }

function parsePuzzle(text: string): Puzzle {
  const lines = text.split('\n').map(s => s.trim()).filter(s => s.length > 0);
  const [w, h] = lines[0].split(' ').map(Number);
  const parse = (s: string) => { const v = s.split(' ').map(Number); return (v.length === 1 && v[0] === 0) ? [] : v; };
  const rows: number[][] = [], cols: number[][] = [];
  for (let r = 0; r < h; r++) rows.push(parse(lines[1 + r]));
  for (let c = 0; c < w; c++) cols.push(parse(lines[1 + h + c]));
  return { w, h, rows, cols };
}

// Propagate a grid in place. Returns 'contradiction' | 'solved' | 'stalled'.
// initR/initC optionally restrict initially-dirty lines (for trial grids where
// only one cell changed relative to an already-propagated grid).
function propagate(p: Puzzle, grid: Int8Array, initR?: number[], initC?: number[]): string {
  const { w, h } = p;
  const rowDirty = new Uint8Array(h);
  const colDirty = new Uint8Array(w);
  if (initR) { for (const r of initR) rowDirty[r] = 1; for (const c of initC!) colDirty[c] = 1; }
  else { rowDirty.fill(1); colDirty.fill(1); }
  const line = new Int8Array(Math.max(w, h));
  let anyRow = true, anyCol = true;
  while (anyRow || anyCol) {
    anyRow = false; anyCol = false;
    for (let r = 0; r < h; r++) {
      if (!rowDirty[r]) continue;
      rowDirty[r] = 0; anyRow = true;
      for (let c = 0; c < w; c++) line[c] = grid[r * w + c];
      const res = solveLine(line.subarray(0, w), p.rows[r]);
      if (res < 0) return 'contradiction';
      if (res > 0) for (let c = 0; c < w; c++) {
        if (grid[r * w + c] !== line[c]) { grid[r * w + c] = line[c]; colDirty[c] = 1; }
      }
    }
    for (let c = 0; c < w; c++) {
      if (!colDirty[c]) continue;
      colDirty[c] = 0; anyCol = true;
      for (let r = 0; r < h; r++) line[r] = grid[r * w + c];
      const res = solveLine(line.subarray(0, h), p.cols[c]);
      if (res < 0) return 'contradiction';
      if (res > 0) for (let r = 0; r < h; r++) {
        if (grid[r * w + c] !== line[r]) { grid[r * w + c] = line[r]; rowDirty[r] = 1; }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stalled';
  return 'solved';
}

// Enumerate placements of a line consistent with its current cells.
// A placement is the list of block start positions. Capped at `cap` results.
function enumPlacements(cells: Int8Array, clue: number[], cap: number): number[][] {
  const n = cells.length, m = clue.length;
  const out: number[][] = [];
  if (m === 0) {
    for (let i = 0; i < n; i++) if (cells[i] === FILLED) return out;
    out.push([]);
    return out;
  }
  // suffix minimum length for blocks k.. (blocks + separators between them)
  const suf = new Int32Array(m + 1);
  for (let k = m - 1; k >= 0; k--) suf[k] = suf[k + 1] + clue[k] + (k < m - 1 ? 1 : 0);
  const starts = new Int32Array(m);
  const rec = (k: number, pos: number) => {
    if (out.length >= cap) return;
    if (k === m) {
      for (let i = pos; i < n; i++) if (cells[i] === FILLED) return;
      out.push(Array.from(starts));
      return;
    }
    const len = clue[k];
    const maxStart = n - suf[k];
    for (let s = pos; s <= maxStart; s++) {
      // cells before s (from pos) must not be FILLED
      let ok = true;
      for (let i = pos; i < s; i++) if (cells[i] === FILLED) { ok = false; break; }
      if (!ok) break; // further s only adds more skipped cells incl. this FILLED one
      for (let i = s; i < s + len; i++) if (cells[i] === EMPTY) { ok = false; break; }
      if (ok && s + len < n && cells[s + len] === FILLED) ok = false; // separator
      if (ok) {
        starts[k] = s;
        rec(k + 1, s + len + 1);
        if (out.length >= cap) return;
      }
      if (cells[s] === FILLED) break; // cannot skip a FILLED cell
    }
  };
  rec(0, 0);
  return out;
}

// DFS: propagate, then branch. If some line has few placements (exact count
// under the cap), branch over the whole line; otherwise branch on one cell.
// (Placement enumeration is capped, so a capped line is never branched on:
// the true placement might be beyond the cap.)
function search(p: Puzzle, grid: Int8Array, budget: { n: number }, depth = 0, initR?: number[], initC?: number[], probeDepth = 1): Int8Array | null {
  let status = initR ? propagate(p, grid, initR, initC) : propagate(p, grid);
  if (status === 'solved') return grid;
  if (status === 'contradiction' || budget.n <= 0) return null;
  // Probing: for each unknown cell, if one value contradicts under propagation,
  // fix the other. Cheap now that trial propagation is incremental.
  if (depth <= probeDepth) {
    let progressed = true;
    while (progressed && status === 'stalled') {
      progressed = false;
      for (let idx = 0; idx < grid.length; idx++) {
        if (grid[idx] !== UNKNOWN) continue;
        if (budget.n <= 0) return null;
        budget.n--;
        const r = (idx / p.w) | 0, c = idx % p.w;
        const t1 = new Int8Array(grid); t1[idx] = FILLED;
        const contraFill = propagate(p, t1, [r], [c]) === 'contradiction';
        let contraEmpty = false;
        if (!contraFill) {
          const t2 = new Int8Array(grid); t2[idx] = EMPTY;
          contraEmpty = propagate(p, t2, [r], [c]) === 'contradiction';
        }
        if (contraFill && contraEmpty) return null;
        if (contraFill || contraEmpty) {
          grid[idx] = contraFill ? EMPTY : FILLED;
          status = propagate(p, grid, [r], [c]);
          if (status !== 'stalled') break;
          progressed = true;
        }
      }
    }
    if (status === 'solved') return grid;
    if (status === 'contradiction') return null;
  }
  const { w, h } = p;
  const line = new Int8Array(Math.max(w, h));
  const CAP = 24;
  let bestIsRow = true, bestIdx = -1, bestPlacements: number[][] | null = null;
  for (let r = 0; r < h; r++) {
    let hasUnknown = false;
    for (let c = 0; c < w; c++) { line[c] = grid[r * w + c]; if (line[c] === UNKNOWN) hasUnknown = true; }
    if (!hasUnknown) continue;
    const pl = enumPlacements(line.subarray(0, w), p.rows[r], CAP);
    if (pl.length === 0) return null;
    if (pl.length < CAP && (!bestPlacements || pl.length < bestPlacements.length)) { bestPlacements = pl; bestIsRow = true; bestIdx = r; if (pl.length === 2) break; }
  }
  if (!bestPlacements || bestPlacements.length > 2) {
    for (let c = 0; c < w; c++) {
      let hasUnknown = false;
      for (let r = 0; r < h; r++) { line[r] = grid[r * w + c]; if (line[r] === UNKNOWN) hasUnknown = true; }
      if (!hasUnknown) continue;
      const pl = enumPlacements(line.subarray(0, h), p.cols[c], CAP);
      if (pl.length === 0) return null;
      if (pl.length < CAP && (!bestPlacements || pl.length < bestPlacements.length)) { bestPlacements = pl; bestIsRow = false; bestIdx = c; if (pl.length === 2) break; }
    }
  }
  if (bestPlacements) {
    const clue = bestIsRow ? p.rows[bestIdx] : p.cols[bestIdx];
    const n = bestIsRow ? w : h;
    for (const placement of bestPlacements) {
      if (budget.n <= 0) return null;
      budget.n--;
      const next = new Int8Array(grid);
      const full = new Int8Array(n).fill(EMPTY);
      for (let k = 0; k < clue.length; k++) for (let i = 0; i < clue[k]; i++) full[placement[k] + i] = FILLED;
      const chR: number[] = [], chC: number[] = [];
      if (bestIsRow) {
        chR.push(bestIdx);
        for (let c = 0; c < w; c++) { const idx = bestIdx * w + c; if (next[idx] === UNKNOWN) { next[idx] = full[c]; chC.push(c); } }
      } else {
        chC.push(bestIdx);
        for (let r = 0; r < h; r++) { const idx = r * w + bestIdx; if (next[idx] === UNKNOWN) { next[idx] = full[r]; chR.push(r); } }
      }
      const res = search(p, next, budget, depth + 1, chR, chC, probeDepth);
      if (res) return res;
    }
    return null;
  }
  // Cell branching: most constrained unknown cell (fewest unknowns in its row+col).
  const rowU = new Int32Array(h), colU = new Int32Array(w);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) if (grid[r * w + c] === UNKNOWN) { rowU[r]++; colU[c]++; }
  let best = -1, bestScore = Infinity;
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] !== UNKNOWN) continue;
    const s = rowU[(i / w) | 0] + colU[i % w];
    if (s < bestScore) { bestScore = s; best = i; }
  }
  if (best < 0) return grid;
  const br = (best / w) | 0, bc = best % w;
  for (const v of [FILLED, EMPTY]) {
    if (budget.n <= 0) return null;
    budget.n--;
    const next = new Int8Array(grid);
    next[best] = v;
    const res = search(p, next, budget, depth + 1, [br], [bc], probeDepth);
    if (res) return res;
  }
  return null;
}

function solvePuzzle(p: Puzzle, budgetN: number): Int8Array {
  const grid = new Int8Array(p.w * p.h);
  const budget = { n: budgetN };
  // Probing pays off on small/medium puzzles; on large sparse ones its root
  // pass costs thousands of steps and fixes almost nothing, so skip it there.
  const probeDepth = p.w * p.h >= 2500 ? -1 : 1;
  const res = search(p, grid, budget, 0, undefined, undefined, probeDepth);
  if (res) return res;
  // Fallback: line-propagated grid, unknowns as empty (still valid format).
  const g2 = new Int8Array(p.w * p.h);
  propagate(p, g2);
  return g2;
}

// ---------- main ----------
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const ids = readdirSync(I).sort();
// Work budget (deterministic): total probe/search steps shared across the set,
// weighted by puzzle area so big puzzles get more; small ones finish early anyway.
let totalArea = 0;
const puzzles: { id: string; p: Puzzle }[] = [];
for (const id of ids) {
  const p = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  puzzles.push({ id, p });
  totalArea += p.w * p.h;
}
for (const { id, p } of puzzles) {
  // Deterministic per-puzzle work caps, sized so the whole set stays well
  // inside the 60 s wall even when a puzzle proves too hard and falls back.
  const area = p.w * p.h;
  const cap = area >= 2500 ? 1200 : 20000;
  const solved = solvePuzzle(p, cap);
  const lines: string[] = [];
  for (let r = 0; r < p.h; r++) {
    let s = '';
    for (let c = 0; c < p.w; c++) s += solved[r * p.w + c] === FILLED ? '#' : '.';
    lines.push(s);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), lines.join('\n') + '\n');
}

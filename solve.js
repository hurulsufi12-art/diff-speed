// A faster drop-in for makefun-diff 1.0.0 (make.fun's own line diff).
//
// Returns, for input { old, new }, exactly the patch makefun-diff 1.0.0 returns.
// Written from the rule in RULES.txt / the vendor header: lines cut after every "\n"
// (\r is part of a line); common prefix, then common suffix; between them Myers's
// greedy search keeping, per diagonal, the path furthest into the old text, with
// deletion winning a tie against insertion, no edge-diagonal pruning, snakes followed
// as far as they go; first path to reach both ends is the script. Patch: header
// "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I", hunks "@ os ol ns nl"
// with "=" / "-" / "+" lines, deletions before insertions per run, at most 3 kept
// lines around each run, runs at most 6 kept lines apart sharing a hunk, a final line
// without a newline written with one plus a "%" line. Identical texts: header only.
//
// Speed comes from representation, not from a different algorithm:
//  - lines are interned once (Map<string, id>) into Uint32Arrays, so every line
//    comparison in the search is one integer comparison;
//  - the Myers search runs on typed arrays with no per-(d,k) allocation: V after
//    each d is one Int32Array snapshot, and the script is recovered by backtracking
//    through the snapshots with the same validity + tie-break rules as the forward
//    search (the snake start is computed from V[d-1], never guessed by walking back
//    while lines match);
//  - the patch is rendered from the interned line strings (no copies).
// No state is kept between calls: every run() builds its structures fresh.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;
const CONTEXT = 3;

/** Count the lines of a text: one after every "\n", plus a last line without one. */
function countLines(text) {
  let n = 0;
  let at = -1;
  for (;;) {
    at = text.indexOf('\n', at + 1);
    if (at < 0) break;
    n++;
  }
  if (text.length > 0 && text.charCodeAt(text.length - 1) !== 10) n++;
  return n;
}

/**
 * A text's lines as ids into `uniq` (shared with the other text, so the same line
 * string has the same id in both). Slices keep the "\n" except for a last line
 * without one; the empty text has no lines.
 */
function tokenize(text, map, uniq) {
  const ids = new Uint32Array(countLines(text));
  let at = 0;
  let i = 0;
  for (;;) {
    const nl = text.indexOf('\n', at);
    if (nl < 0) break;
    const line = text.slice(at, nl + 1);
    let id = map.get(line);
    if (id === undefined) {
      id = uniq.length;
      map.set(line, id);
      uniq.push(line);
    }
    ids[i++] = id;
    at = nl + 1;
  }
  if (at < text.length) {
    const line = text.slice(at);
    let id = map.get(line);
    if (id === undefined) {
      id = uniq.length;
      map.set(line, id);
      uniq.push(line);
    }
    ids[i++] = id;
  }
  return ids;
}

/** make.fun's own patch of input.old into input.new. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const oldText = input.old;
  const newText = input.new;

  // Identical texts are the header alone.
  if (oldText === newText) {
    let n = 0;
    let at = -1;
    for (;;) {
      at = oldText.indexOf('\n', at + 1);
      if (at < 0) break;
      n++;
    }
    if (oldText.length > 0 && oldText.charCodeAt(oldText.length - 1) !== 10) n++;
    return `makefun-diff/1 old=${n} new=${n} hunks=0 deleted=0 inserted=0\n`;
  }

  const map = new Map();
  const uniq = [];
  const A = tokenize(oldText, map, uniq);
  const B = tokenize(newText, map, uniq);
  const n = A.length;
  const m = B.length;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;
  const a0 = prefix;
  const b0 = prefix;
  const n2 = n - prefix - suffix;
  const m2 = m - prefix - suffix;

  // ---- Myers's greedy search over the trimmed region, on typed arrays ----
  // snaps[d] is V after d edits: Int32Array(2d+1), index k+d, value x (old lines
  // consumed after the snake), -1 when no path reaches that diagonal.
  const snaps = [];
  let D = 0;
  {
    const v0 = new Int32Array(1);
    let x = 0;
    const xLim0 = n2 < m2 ? n2 : m2;
    while (x < xLim0 && A[a0 + x] === B[b0 + x]) x++;
    v0[0] = x;
    snaps.push(v0);
    if (x < n2 || x - 0 < m2) {
      const maxEdit = n2 + m2;
      let found = -1;
      for (let d = 1; d <= maxEdit && found < 0; d++) {
        const prev = snaps[d - 1];
        const cur = new Int32Array(2 * d + 1);
        // One (d, k) step: furthest into the old text of the deletion candidate
        // (V[d-1][k-1] + 1, needs an old line left) and the insertion candidate
        // (V[d-1][k+1], needs a new line left); the deletion wins a tie.
        // Diagonal k = -d has only the insertion candidate, k = d only the
        // deletion one; the middle diagonals have both, in range by construction.
        // k = -d: insertion only.
        {
          const k = -d;
          const vIns = prev[0];
          if (vIns >= 0 && vIns - (k + 1) < m2) {
            let x = vIns;
            const xLim = n2 < m2 + k ? n2 : m2 + k;
            const bOff = b0 - k;
            while (x < xLim && A[a0 + x] === B[bOff + x]) x++;
            cur[0] = x;
            if (x >= n2 && x - k >= m2) found = d;
          } else cur[0] = -1;
        }
        if (found < 0) {
          for (let k = -d + 2, idx = 2; k <= d - 2; k += 2, idx += 2) {
            const vDel = prev[idx - 2];
            const vIns = prev[idx];
            const canDel = vDel >= 0 && vDel < n2;
            const canIns = vIns >= 0 && vIns - (k + 1) < m2;
            if (!canDel && !canIns) {
              cur[idx] = -1;
              continue;
            }
            let x = canDel && (!canIns || vDel + 1 >= vIns) ? vDel + 1 : vIns;
            // Snake: y = x - k, so y < m2 iff x < m2 + k; one bound covers both.
            const xLim = n2 < m2 + k ? n2 : m2 + k;
            const bOff = b0 - k;
            while (x < xLim && A[a0 + x] === B[bOff + x]) x++;
            cur[idx] = x;
            if (x >= n2 && x - k >= m2) {
              found = d;
              break;
            }
          }
        }
        if (found < 0) {
          // k = d: deletion only.
          const k = d;
          const vDel = prev[2 * d - 2];
          if (vDel >= 0 && vDel < n2) {
            let x = vDel + 1;
            const xLim = n2 < m2 + k ? n2 : m2 + k;
            const bOff = b0 - k;
            while (x < xLim && A[a0 + x] === B[bOff + x]) x++;
            cur[2 * d] = x;
            if (x >= n2 && x - k >= m2) found = d;
          } else cur[2 * d] = -1;
        }
        if (found < 0) snaps.push(cur); // the final depth's snapshot is never read back
      }
      if (found < 0) throw new Error('makefun-diff: the search ended without reaching both ends');
      D = found;
    }
  }

  // ---- Backtrack through the snapshots into runs (reversed, then flipped) ----
  // At depth d the point (x, y) is the snake end on diagonal k = x - y. The snake
  // start is the candidate the forward search chose (from V[d-1] with the same
  // validity and tie-break), so the snake is exactly the KEEPs from there to (x, y).
  const rev = [];
  const pushRev = (kind, count) => {
    const last = rev[rev.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else rev.push({ kind, count });
  };
  {
    let x = n2;
    let y = m2;
    for (let d = D; d >= 1; d--) {
      const k = x - y;
      const prev = snaps[d - 1];
      const vDel = prev[k + d - 2] ?? -1;
      const vIns = prev[k + d] ?? -1;
      const canDel = vDel >= 0 && vDel < n2;
      const canIns = vIns >= 0 && vIns - (k + 1) < m2;
      let xs;
      let ys;
      let isDel;
      if (canDel && (!canIns || vDel + 1 >= vIns)) {
        isDel = true;
        xs = vDel + 1;
        ys = xs - k;
      } else {
        isDel = false;
        xs = vIns;
        ys = xs - k;
      }
      if (x - xs > 0) pushRev(KEEP, x - xs);
      pushRev(isDel ? DELETE : INSERT, 1);
      if (isDel) { x = xs - 1; y = ys; } else { x = xs; y = ys - 1; }
    }
    // The d = 0 snake, from the origin to (x, y).
    if (x > 0) pushRev(KEEP, x);
  }

  // The runs, in order: common prefix, the backtracked script, common suffix.
  const runs = [];
  const pushRun = (kind, count) => {
    if (count <= 0) return;
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runs.push({ kind, count });
  };
  pushRun(KEEP, prefix);
  for (let i = rev.length - 1; i >= 0; i--) pushRun(rev[i].kind, rev[i].count);
  pushRun(KEEP, suffix);

  // ---- The change runs and the hunks ----
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  // ---- Render ----
  const written = (op, line) => (line.charCodeAt(line.length - 1) === 10 ? `${op}${line}` : `${op}${line}\n%\n`);
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', uniq[A[at]]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', uniq[A[c.o + i]]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', uniq[B[c.p + i]]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', uniq[A[at]]));
  }
  return out.join('');
}

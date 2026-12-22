// Finds what two versions of a list have in common. The amount of work is
// bounded and never depends on the clock, so the same input always gives the
// same answer and hostile input cannot hang a tab.

export type Pair = [a: number, b: number];
const workLimit = 12_000_000,
  tableLimit = 250_000;

/** Positions of equal items in both lists, in order, like a careful diff. */
export function common(a: readonly string[], b: readonly string[]): Pair[] {
  const pairs: Pair[] = [];
  let work = 0;
  const todo: [number, number, number, number][] = [[0, a.length, 0, b.length]];
  while (todo.length) {
    let [a0, a1, b0, b1] = todo.pop()!;
    while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) pairs.push([a0++, b0++]);
    while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1])
      pairs.push([--a1, --b1]);
    const n = a1 - a0,
      m = b1 - b0;
    if (!n || !m) continue;
    // Beyond the limit the rest counts as changed.
    if ((work += n + m) > workLimit) continue;
    const anchors = unique(a, a0, a1, b, b0, b1);
    if (anchors.length) {
      pairs.push(...anchors);
      let i = a0,
        j = b0;
      for (const [x, y] of anchors) {
        todo.push([i, x, j, y]);
        i = x + 1;
        j = y + 1;
      }
      todo.push([i, a1, j, b1]);
    } else if (n * m <= tableLimit && (work += n * m) <= workLimit)
      pairs.push(...longest(a, a0, a1, b, b0, b1));
  }
  return pairs.sort((x, y) => x[0] - y[0]);
}
/** Items that occur once on each side, in an order both sides agree on. */
function unique(
  a: readonly string[],
  a0: number,
  a1: number,
  b: readonly string[],
  b0: number,
  b1: number,
): Pair[] {
  const seen = new Map<string, { a: number; b: number }>();
  for (let i = a0; i < a1; i++)
    seen.set(a[i], { a: seen.has(a[i]) ? -1 : i, b: -2 });
  for (let j = b0; j < b1; j++) {
    const item = seen.get(b[j]);
    if (item) item.b = item.b === -2 ? j : -1;
  }
  const both: Pair[] = [];
  for (const item of seen.values())
    if (item.a >= 0 && item.b >= 0) both.push([item.a, item.b]);
  both.sort((x, y) => x[0] - y[0]);
  return increasing(both);
}
/** The longest run of pairs whose second numbers increase. */
export function increasing(pairs: readonly Pair[]): Pair[] {
  const ends: number[] = [],
    previous: number[] = [];
  pairs.forEach(([, y], i) => {
    let low = 0,
      high = ends.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (pairs[ends[mid]][1] < y) low = mid + 1;
      else high = mid;
    }
    previous[i] = low ? ends[low - 1] : -1;
    ends[low] = i;
  });
  const result: Pair[] = [];
  for (let i = ends.at(-1) ?? -1; i >= 0; i = previous[i])
    result.push(pairs[i]);
  return result.reverse();
}
/** The longest common subsequence, for short stretches of repeated items. */
function longest(
  a: readonly string[],
  a0: number,
  a1: number,
  b: readonly string[],
  b0: number,
  b1: number,
): Pair[] {
  const n = a1 - a0,
    m = b1 - b0,
    width = m + 1;
  const table = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      table[i * width + j] =
        a[a0 + i] === b[b0 + j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
  const pairs: Pair[] = [];
  for (let i = 0, j = 0; i < n && j < m;)
    if (a[a0 + i] === b[b0 + j]) pairs.push([a0 + i++, b0 + j++]);
    else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) i++;
    else j++;
  return pairs;
}

/** Items [from, to) of the base became [start, end) of a side. */
export type Hunk = { from: number; to: number; start: number; end: number };
/** What lies between the pairs. */
export function gaps(pairs: readonly Pair[], n: number, m: number): Hunk[] {
  const hunks: Hunk[] = [];
  let from = 0,
    start = 0;
  for (const [i, j] of [...pairs, [n, m] as Pair]) {
    if (i > from || j > start) hunks.push({ from, to: i, start, end: j });
    from = i + 1;
    start = j + 1;
  }
  return hunks;
}

/** A stretch of the base that at least one side changed. */
export type Region = { from: number; to: number; mine: Hunk[]; theirs: Hunk[] };
/**
 * Groups the changes of both sides. Changes to different items stay apart,
 * also when they are next to each other. Two additions at one place, or an
 * addition inside something the other side changed, belong together.
 */
export function regions(mine: readonly Hunk[], theirs: readonly Hunk[]) {
  const all = [
    ...mine.map((hunk) => ({ hunk, side: "mine" as const })),
    ...theirs.map((hunk) => ({ hunk, side: "theirs" as const })),
  ].sort((a, b) => a.hunk.from - b.hunk.from || a.hunk.to - b.hunk.to);
  const result: Region[] = [];
  for (const { hunk, side } of all) {
    const last = result.at(-1);
    const joins =
      last &&
      (hunk.from < last.to ||
        (hunk.from === hunk.to &&
          last.from === last.to &&
          hunk.from === last.from));
    if (joins) {
      last.to = Math.max(last.to, hunk.to);
      last[side].push(hunk);
    } else {
      const region: Region = {
        from: hunk.from,
        to: hunk.to,
        mine: [],
        theirs: [],
      };
      region[side].push(hunk);
      result.push(region);
    }
  }
  return result;
}
/** A region as one side has it. */
export function content<T>(
  region: Region,
  base: readonly T[],
  side: readonly T[],
  hunks: readonly Hunk[],
): T[] {
  const result: T[] = [];
  let at = region.from;
  for (const h of hunks) {
    for (; at < h.from; at++) result.push(base[at]);
    for (let j = h.start; j < h.end; j++) result.push(side[j]);
    at = h.to;
  }
  for (; at < region.to; at++) result.push(base[at]);
  return result;
}

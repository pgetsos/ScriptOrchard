// Proofs about a story that has too many states to visit one by one. Numbers
// are grouped into cells in which every condition gives the same answer. What
// cannot happen with cells cannot happen in the game, and a conversation that
// always has a way out with cells always has one in the game.
import { applied, holds } from "./game.ts";
import {
  DONE,
  FAILED,
  OPEN,
  type Change,
  type Edge,
  type Rule,
  type Story,
  type Test,
  type World,
} from "./story.ts";

/** One number, or all numbers strictly between two limits. */
type Cell = { low: number; high: number; example: number };
const point = (n: number): Cell => ({ low: n, high: n, example: n });
const between = (low: number, high: number): Cell => ({
  low,
  high,
  example:
    low === -Infinity
      ? high - Math.max(1, Math.abs(high))
      : high === Infinity
        ? low + Math.max(1, Math.abs(low))
        : low + (high - low) / 2,
});
/** More cells than this for one variable are grouped more coarsely. */
const finest = 200;

/** Whole numbers for a list of decimals, or nothing beyond six decimals. */
function scale(values: number[]) {
  for (let factor = 1; factor <= 1e6; factor *= 10)
    if (
      values.every(
        (n) =>
          Math.abs(n * factor) < 1e12 &&
          Math.abs(Math.round(n * factor) - n * factor) < 1e-6 &&
          (!n || Math.round(n * factor)),
      )
    )
      return factor;
}
const divisor = (a: number, b: number): number => (b ? divisor(b, a % b) : a);

function cellsOf(initial: number, tests: number[], changes: Change[]): Cell[] {
  const bases = [
    ...new Set([
      initial,
      ...changes.filter((c) => c.op === "set").map((c) => c.value),
    ]),
  ];
  const steps = changes.filter((c) => c.op === "add").map((c) => c.value);
  if (!steps.length) return bases.sort((a, b) => a - b).map(point);
  // Steps of whole units only reach a grid of numbers. Keep each of them near
  // the tested values and group the rest.
  const factor = scale([...bases, ...steps]);
  if (factor) {
    const whole = (n: number) => Math.round(n * factor);
    const unit = steps.map((n) => Math.abs(whole(n))).reduce(divisor);
    const down = Math.max(0, ...steps.map((n) => -n)),
      up = Math.max(0, ...steps);
    const lowest = Math.min(...tests),
      highest = Math.max(...tests);
    for (const [low, high] of [
      [
        Math.min(lowest - up * 2, ...bases),
        Math.max(highest + down * 2, ...bases),
      ],
      [lowest, highest],
    ]) {
      const grid = new Set<number>();
      const from = Math.ceil(low * factor - 1e-6),
        to = Math.floor(high * factor + 1e-6);
      if (((to - from) / unit) * bases.length > finest * 2) continue;
      for (const base of bases) {
        const offset = (((whole(base) - from) % unit) + unit) % unit;
        for (let n = from + offset; n <= to; n += unit) grid.add(n / factor);
      }
      if (grid.size > finest) continue;
      return [
        between(-Infinity, low),
        ...[...grid].sort((a, b) => a - b).map(point),
        between(high, Infinity),
      ];
    }
  }
  const stops = [...new Set([...tests, ...bases])].sort((a, b) => a - b);
  return [
    between(-Infinity, stops[0]),
    ...stops.flatMap((n, i) =>
      i + 1 < stops.length ? [point(n), between(n, stops[i + 1])] : [point(n)],
    ),
    between(stops.at(-1)!, Infinity),
  ];
}
const close = (a: number, b: number) => holds(a, "=", b);
function cellAt(cells: Cell[], n: number) {
  const exact = cells.findIndex((c) => c.low === c.high && close(c.low, n));
  if (exact >= 0) return exact;
  const inside = cells.findIndex((c) => n > c.low && n < c.high);
  if (inside < 0) throw Error("Uncovered value " + n);
  return inside;
}
/** Every cell a change can lead to. */
function after(cells: Cell[], from: number, change: Change): number[] {
  if (change.op === "set") return [cellAt(cells, change.value)];
  const { low, high } = cells[from];
  if (low === high) return [cellAt(cells, applied(low, change))];
  const a = low + change.value,
    b = high + change.value;
  return cells.flatMap((c, i) =>
    (
      c.low === c.high
        ? c.low > a && c.low < b && !close(c.low, a) && !close(c.low, b)
        : Math.max(a, c.low) < Math.min(b, c.high) &&
          !close(Math.max(a, c.low), Math.min(b, c.high))
    )
      ? [i]
      : [],
  );
}

export type Proof = {
  /** Lines and choices that some way of playing may reach. */
  lines: Set<number>;
  edges: Set<Edge>;
  /** Lines the game may be able to start. */
  starts: Set<number>;
  /** Starts whose conversations always leave a way to an ending. */
  safe: Set<number>;
  /** True when a conversation in this world can never reach an ending. */
  doomed: (start: number, line: number, world: World) => boolean;
};

export function prove(s: Story, limit: number): Proof | undefined {
  const variables = [...s.tested],
    quests = [...s.tracked];
  const all = s.edges.flat().filter((e) => !e.broken);
  const lists = [
    ...s.gates.flat(),
    ...all.flatMap((e) => e.rules),
    ...quests.flatMap((q) => s.quests[q].failure),
  ];
  const cells = new Map<number, Cell[]>();
  const offset = new Map<number, number>();
  let width = 0;
  for (const v of variables) {
    const list = cellsOf(
      s.initial.values[v],
      lists.flatMap((r) => r.flatMap((t) => (t.v === v ? [t.value] : []))),
      all.flatMap((e) => e.changes.filter((c) => c.v === v)),
    );
    cells.set(v, list);
    offset.set(v, width);
    width += list.length;
  }
  const questAt = new Map(quests.map((q, i) => [q, width + i * 3]));
  width += quests.length * 3;
  if (width * s.gates.length > 5e7) return;

  const answers = new Map<Test, boolean[]>();
  const answer = (t: Test) => {
    let list = answers.get(t);
    if (!list) {
      list = (cells.get(t.v) ?? []).map((c) => holds(c.example, t.op, t.value));
      answers.set(t, list);
    }
    return list;
  };
  const moves = new Map<Change, number[][]>();
  const move = (c: Change) => {
    let list = moves.get(c);
    if (!list) {
      const own = cells.get(c.v)!;
      list = own.map((_, i) => after(own, i, c));
      moves.set(c, list);
    }
    return list;
  };

  // First, what each variable and quest may be at every line, one by one.
  // "Possible" is a table with a mark for each cell and quest status.
  type Possible = Uint8Array;
  const cellsIn = (p: Possible, v: number) => {
    const from = offset.get(v)!;
    return cells.get(v)!.flatMap((_, i) => (p[from + i] ? [i] : []));
  };
  /** Leaves only what satisfies the rules. False when nothing does. */
  function narrow(p: Possible, rules: Rule[]) {
    for (const rule of rules) {
      const tests = rule.filter((t) => t.v >= 0);
      if (!tests.length) return false;
      const v = tests[0].v;
      if (tests.every((t) => t.v === v)) {
        const from = offset.get(v)!;
        let some = false;
        for (const i of cellsIn(p, v))
          if (tests.some((t) => answer(t)[i])) some = true;
          else p[from + i] = 0;
        if (!some) return false;
      } else if (!tests.some((t) => cellsIn(p, t.v).some((i) => answer(t)[i])))
        return false;
    }
    return true;
  }
  const certain = (p: Possible, rules: Rule[]) =>
    rules.every((rule) =>
      rule.some((t) => t.v >= 0 && cellsIn(p, t.v).every((i) => answer(t)[i])),
    );
  function follow(before: Possible, e: Edge) {
    const p = before.slice();
    if (e.quest >= 0) {
      const { dependencies, failure } = s.quests[e.quest];
      if (!p[questAt.get(e.quest)! + OPEN]) return;
      if (failure.length && certain(p, failure)) return;
      for (const d of dependencies) {
        const at = questAt.get(d);
        if (at === undefined || !p[at + DONE]) return;
        p[at + OPEN] = p[at + FAILED] = 0;
      }
    }
    if (!narrow(p, e.rules)) return;
    for (const c of e.changes) {
      const from = offset.get(c.v);
      if (from === undefined) continue;
      const next = new Set(cellsIn(p, c.v).flatMap((i) => move(c)[i]));
      p.fill(0, from, from + cells.get(c.v)!.length);
      for (const i of next) p[from + i] = 1;
    }
    if (e.quest >= 0) {
      const at = questAt.get(e.quest)!;
      p[at + OPEN] = p[at + FAILED] = 0;
      p[at + DONE] = 1;
    }
    for (const q of quests) {
      const at = questAt.get(q)!,
        { failure } = s.quests[q];
      if (!p[at + OPEN] || !failure.length) continue;
      if (!narrow(p.slice(), failure)) continue;
      p[at + FAILED] = 1;
      if (certain(p, failure)) p[at + OPEN] = 0;
    }
    if (e.target >= 0 && !narrow(p, s.gates[e.target])) return;
    return p;
  }
  const outside: Possible = new Uint8Array(width);
  for (const v of variables)
    outside[offset.get(v)! + cellAt(cells.get(v)!, s.initial.values[v])] = 1;
  for (const q of quests) outside[questAt.get(q)! + s.initial.quests[q]] = 1;
  const origin = outside.slice();
  const before = (start: number) => (start === s.opening ? origin : outside);
  const at: (Possible | undefined)[] = s.gates.map(() => undefined);
  const mayEdges = new Set<Edge>(),
    mayStart = new Set<number>();
  const queue = new Set<number>([-1]);
  const add = (into: Possible, from: Possible) => {
    let grew = false;
    for (let i = 0; i < width; i++)
      if (from[i] && !into[i]) {
        into[i] = 1;
        grew = true;
      }
    return grew;
  };
  const arrive = (line: number, p: Possible) => {
    if (line < 0) {
      if (add(outside, p)) queue.add(-1);
    } else if (!at[line]) {
      at[line] = p.slice();
      queue.add(line);
    } else if (add(at[line], p)) queue.add(line);
  };
  let work = 0;
  for (const line of queue) {
    queue.delete(line);
    if ((work += width) > 3e8) return;
    if (line < 0) {
      for (const start of s.starts) {
        const p = before(start).slice();
        if (!narrow(p, s.gates[start])) continue;
        mayStart.add(start);
        arrive(start, p);
      }
      continue;
    }
    const here = at[line]!;
    if (!s.edges[line].length) arrive(-1, here);
    for (const e of s.edges[line]) {
      if (e.broken) continue;
      work += width;
      const p = follow(here, e);
      if (!p) continue;
      mayEdges.add(e);
      arrive(e.target, p);
    }
  }

  // Then each conversation on its own, with every combination of the values
  // that matter inside it, from everything the rest of the story can leave.
  const lines = new Set<number>(),
    edges = new Set<Edge>(),
    safe = new Set<number>();
  const starts = new Set(mayStart);
  const hopeless = new Map<number, (line: number, world: World) => boolean>();
  let budget = limit;
  for (const start of mayStart) {
    const inside = new Set([start]);
    const local: Edge[] = [];
    for (const line of inside)
      for (const e of s.edges[line])
        if (mayEdges.has(e)) {
          local.push(e);
          if (e.target >= 0) inside.add(e.target);
        }
    const result = conversation(start, inside, local);
    if (!result) {
      // Fall back to the first, coarser answer.
      for (const line of inside) lines.add(line);
      for (const e of local) edges.add(e);
      continue;
    }
    if (!result.lines.size) starts.delete(start);
    for (const line of result.lines) lines.add(line);
    for (const e of result.edges) edges.add(e);
    if (result.safe) safe.add(start);
    hopeless.set(start, result.doomed);
  }

  function conversation(start: number, inside: Set<number>, local: Edge[]) {
    const myQuests = new Set(
      local.flatMap((e) => (e.quest >= 0 ? [e.quest] : [])),
    );
    for (const q of myQuests)
      for (const d of s.quests[q].dependencies) if (d >= 0) myQuests.add(d);
    const mine = new Set<number>();
    for (const rules of [
      ...[...inside].map((line) => s.gates[line]),
      ...local.map((e) => e.rules),
      ...[...myQuests].map((q) => s.quests[q].failure),
    ])
      for (const t of rules.flat()) if (t.v >= 0) mine.add(t.v);
    const vars = [...mine],
      goals = [...myQuests];
    const place = new Map(vars.map((v, i) => [v, i]));
    const goalAt = new Map(goals.map((q, i) => [q, vars.length + i]));
    type Combination = number[];
    const met = (c: Combination, rules: Rule[]) =>
      rules.every((rule) =>
        rule.some((t) => t.v >= 0 && answer(t)[c[place.get(t.v)!]]),
      );
    const failing = (c: Combination, q: number) =>
      s.quests[q].failure.length > 0 && met(c, s.quests[q].failure);

    const states: { line: number; c: Combination }[] = [];
    const index = new Map<string, number>();
    const name = (line: number, c: Combination) => line + ":" + c.join();
    const visit = (line: number, c: Combination) => {
      const key = name(line, c);
      let i = index.get(key);
      if (i === undefined) {
        i = states.push({ line, c }) - 1;
        index.set(key, i);
      }
      return i;
    };
    // Every combination the conversation may start with.
    const options = [
      ...vars.map((v) => cellsIn(before(start), v)),
      ...goals.map((q) =>
        [OPEN, DONE, FAILED].filter((x) => before(start)[questAt.get(q)! + x]),
      ),
    ];
    if (options.reduce((n, o) => n * o.length, 1) > budget) return;
    const enter = (c: Combination) => {
      if (c.length < options.length) {
        for (const x of options[c.length]) enter([...c, x]);
        return;
      }
      // Failure rules apply at once, so an open quest never meets them.
      if (goals.some((q) => c[goalAt.get(q)!] === OPEN && failing(c, q)))
        return;
      if (met(c, s.gates[start])) visit(start, c);
    };
    enter([]);

    const reached = new Set<number>(),
      taken = new Set<Edge>();
    /** Ways on for each state. -1 stands for an ending. */
    const sure: number[][][] = [],
      maybe: number[][] = [];
    for (let i = 0; i < states.length; i++) {
      if (states.length > budget) return;
      const { line, c } = states[i];
      reached.add(line);
      sure[i] = [];
      maybe[i] = [];
      if (!s.edges[line].length) {
        sure[i].push([-1]);
        maybe[i].push(-1);
      }
      for (const e of s.edges[line]) {
        if (!mayEdges.has(e) || !met(c, e.rules)) continue;
        if (
          e.quest >= 0 &&
          (c[goalAt.get(e.quest)!] !== OPEN ||
            failing(c, e.quest) ||
            s.quests[e.quest].dependencies.some(
              (d) => d < 0 || c[goalAt.get(d)!] !== DONE,
            ))
        )
          continue;
        let next: Combination[] = [c.slice()];
        for (const change of e.changes) {
          const p = place.get(change.v);
          if (p === undefined) continue;
          next = next.flatMap((x) =>
            move(change)[x[p]].map((cell) =>
              x.map((old, k) => (k === p ? cell : old)),
            ),
          );
          if (next.length > 5000) return;
        }
        const allowed = next.filter(
          (x) => e.target < 0 || met(x, s.gates[e.target]),
        );
        if (!allowed.length) continue;
        taken.add(e);
        const targets = allowed.map((x) => {
          if (e.target < 0) return -1;
          if (e.quest >= 0) x[goalAt.get(e.quest)!] = DONE;
          for (const q of goals)
            if (x[goalAt.get(q)!] === OPEN && failing(x, q))
              x[goalAt.get(q)!] = FAILED;
          return visit(e.target, x);
        });
        maybe[i].push(...targets);
        // With only some of the results allowed, the choice may be locked.
        if (allowed.length === next.length) sure[i].push(targets);
      }
    }
    budget -= states.length;

    /** Works backwards from the endings. */
    function back(ways: number[][][]) {
      const good = new Set<number>();
      const users = new Map<number, number[]>();
      const missing: { state: number; left: number }[] = [];
      const queue: number[] = [];
      ways.forEach((list, state) =>
        list.forEach((way) => {
          const needs = [...new Set(way)].filter((x) => x >= 0);
          const n = missing.push({ state, left: needs.length }) - 1;
          for (const x of needs) {
            if (!users.has(x)) users.set(x, []);
            users.get(x)!.push(n);
          }
          if (!needs.length) queue.push(state);
        }),
      );
      for (const state of queue) {
        if (good.has(state)) continue;
        good.add(state);
        for (const n of users.get(state) ?? [])
          if (!--missing[n].left) queue.push(missing[n].state);
      }
      return good;
    }
    const secure = back(sure),
      hopeful = back(maybe.map((list) => list.map((x) => [x])));
    return {
      lines: reached,
      edges: taken,
      safe: secure.size === states.length,
      doomed(line: number, world: World) {
        const i = index.get(
          name(line, [
            ...vars.map((v) => cellAt(cells.get(v)!, world.values[v])),
            ...goals.map((q) => world.quests[q]),
          ]),
        );
        return i !== undefined && !hopeful.has(i);
      },
    };
  }

  return {
    lines,
    edges,
    starts,
    safe,
    doomed: (start, line, world) => hopeless.get(start)?.(line, world) ?? false,
  };
}

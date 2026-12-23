import type { Game } from "./model.ts";
import { holds } from "./game.ts";
import { english, message, type Say } from "./message.ts";
import { prove, type Proof } from "./reach.ts";
import {
  compile,
  follow,
  met,
  type Edge,
  type Story,
  type World,
} from "./story.ts";

type Node = {
  /** The line being spoken, or -1 between conversations. */
  line: number;
  world: World;
  /** Conversations that cannot be played again. */
  used: string;
  /** The line this conversation started with. */
  start: number;
  parent: number;
  edge?: Edge;
  /** Earlier steps of the same conversation that lead here. */
  back: number[];
};
type Search = {
  nodes: Node[];
  /** The number of every node by its line and everything that matters. */
  seen: Map<string, number>;
  /** The same without what was played before. */
  worlds: Map<string, number>;
  key: (line: number, world: World) => string;
  blocked: Set<number>;
  /** Nodes with a way to an ending. */
  escapes: Set<number>;
  endings: Map<
    string,
    { index: number; /** The choice that ends it. */ last?: string }
  >;
  lines: Set<number>;
  edges: Set<Edge>;
  /** Starts whose requirements held at least once. */
  starts: Set<number>;
  complete: boolean;
};

/**
 * How a variable tells worlds apart. Past the last tested number it stays
 * there unless something lowers it again, so those worlds are alike and a
 * choice that adds 1 for ever has an end.
 */
function distinctions(s: Story, rough: boolean) {
  const tests = new Map<number, number[]>();
  const add = (v: number, n: number) => {
    if (!tests.has(v)) tests.set(v, []);
    tests.get(v)!.push(n);
  };
  const edges = s.edges.flat().filter((e) => !e.broken);
  for (const rule of [
    ...s.gates.flat(),
    ...edges.flatMap((e) => e.rules),
    ...[...s.tracked].flatMap((q) => s.quests[q].failure),
  ])
    for (const t of rule) if (t.v >= 0) add(t.v, t.value);
  return [...s.tested].map((v) => {
    const steps = edges.flatMap((e) =>
      e.changes.flatMap((c) => (c.v === v && c.op === "add" ? [c.value] : [])),
    );
    const up = Math.max(0, ...steps),
      down = Math.max(0, ...steps.map((n) => -n));
    const list = [...new Set(tests.get(v))].sort((a, b) => a - b);
    const high = list.at(-1)! + (rough ? down * 2 : 0),
      low = list[0] - (rough ? up * 2 : 0);
    return {
      v,
      name(n: number) {
        if (!steps.length) {
          const above = list.findIndex((t) => !holds(n, ">", t));
          return above < 0
            ? "+"
            : (holds(n, "=", list[above]) ? "=" : "<") + above;
        }
        if ((rough || !down) && holds(n, ">", high)) return "+";
        if ((rough || !up) && holds(n, "<", low)) return "-";
        return String(n);
      },
    };
  });
}

/** The variables and quests that matter from each start until its ending. */
function concerns(s: Story) {
  return new Map(
    s.starts.map((start) => {
      const lines = new Set([start]),
        variables = new Set<number>(),
        quests = new Set<number>();
      let moves = false;
      const see = (rules: Story["gates"][number]) => {
        for (const t of rules.flat()) if (t.v >= 0) variables.add(t.v);
      };
      for (const line of lines) {
        see(s.gates[line]);
        for (const e of s.edges[line]) {
          if (e.broken) continue;
          if (e.target >= 0) lines.add(e.target);
          see(e.rules);
          if (e.quest >= 0) quests.add(e.quest);
          moves ||= e.quest >= 0 || e.changes.some((c) => s.tested.has(c.v));
        }
      }
      for (const q of quests) {
        see(s.quests[q].failure);
        for (const d of s.quests[q].dependencies) if (d >= 0) quests.add(d);
      }
      return [start, { variables, quests, moves }];
    }),
  );
}

/**
 * Plays the story step by step: any start whose requirements hold, then every
 * choice, then the next start with the state the last conversation left.
 * A rough search follows only worlds that show some start something new, so
 * it gets around a large story but can miss combinations. A "once" search
 * never plays a conversation twice.
 */
function search(
  s: Story,
  limit: number,
  mode: "all" | "rough" | "once",
): Search {
  const rough = mode === "rough",
    matters = concerns(s);
  const single = (start: number) =>
    mode === "once" && matters.get(start)!.moves;
  const parts = distinctions(s, rough),
    tracked = [...s.tracked];
  const nodes: Node[] = [],
    seen = new Map<string, number>(),
    known = new Set<string>();
  const result: Search = {
    nodes,
    seen,
    worlds: new Map(),
    key: (line, world) =>
      line +
      ":" +
      parts.map((p) => p.name(world.values[p.v])).join() +
      ":" +
      tracked.map((q) => world.quests[q]).join(""),
    blocked: new Set(),
    escapes: new Set(),
    endings: new Map(),
    lines: new Set(),
    edges: new Set(),
    starts: new Set(),
    complete: !rough,
  };
  let transitions = 0;
  const queue: number[] = [],
    later: (() => void)[] = [];
  function push(
    line: number,
    world: World,
    used: string,
    start: number,
    parent: number,
    edge?: Edge,
  ) {
    const plain = result.key(line, world),
      key = plain + used;
    const old = seen.get(key);
    if (old !== undefined) {
      if (line >= 0 && edge) nodes[old].back.push(parent);
      return;
    }
    if (nodes.length >= limit) {
      result.complete = false;
      return;
    }
    seen.set(key, nodes.length);
    if (!result.worlds.has(plain)) result.worlds.set(plain, nodes.length);
    queue.push(nodes.length);
    nodes.push({
      line,
      world,
      used,
      start,
      parent,
      edge,
      back: line >= 0 && edge ? [parent] : [],
    });
  }
  push(-1, s.initial, "", -1, -1);
  for (let next = 0; ; next++) {
    if (next >= queue.length) {
      later.shift()?.();
      if (next >= queue.length && !later.length) break;
      if (next >= queue.length) {
        next--;
        continue;
      }
    }
    const i = queue[next],
      { line, world, used, start } = nodes[i];
    if (line < 0) {
      const open: { at: number; fresh: boolean }[] = [];
      for (const at of s.starts) {
        if (at === s.opening && i) continue;
        if (!met(s.gates[at], world.values)) continue;
        result.starts.add(at);
        const mark = " " + at + ";";
        if (single(at) && used.includes(mark)) continue;
        const part = matters.get(at)!;
        if (!rough) {
          open.push({ at, fresh: true });
          continue;
        }
        const view =
          at +
          ":" +
          parts
            .filter((p) => part.variables.has(p.v))
            .map((p) => p.name(world.values[p.v]))
            .join() +
          ":" +
          [...part.quests].map((q) => world.quests[q]).join("");
        const fresh = !known.has(view);
        known.add(view);
        if (fresh || part.moves) open.push({ at, fresh });
      }
      if (!open.some((x) => x.fresh)) continue;
      for (const { at, fresh } of open) {
        const next = single(at)
          ? (used + " " + at + ";")
              .split(/(?<=;)/)
              .sort()
              .join("")
          : used;
        if (fresh) push(at, world, next, at, i);
        else later.push(() => push(at, world, next, at, i));
      }
      continue;
    }
    result.lines.add(line);
    if (!s.edges[line].length) {
      result.escapes.add(i);
      if (!result.endings.has("line " + line))
        result.endings.set("line " + line, { index: i });
      push(-1, world, used, -1, i);
      continue;
    }
    let ways = 0;
    for (const e of s.edges[line]) {
      if (++transitions > limit * 12.5) {
        result.complete = false;
        // This node was not looked at in full, so it is not blocked.
        ways = 1;
        break;
      }
      const after = follow(s, world, e);
      if (!after) continue;
      ways++;
      if (!after.values.every(Number.isFinite)) {
        result.complete = false;
        continue;
      }
      result.edges.add(e);
      if (e.target < 0) {
        result.escapes.add(i);
        const name = "choice " + line + " " + e.at;
        if (!result.endings.has(name))
          result.endings.set(name, {
            index: i,
            last: s.game.lines[line].choices[e.at].text,
          });
      }
      push(e.target, after, used, e.target < 0 ? -1 : start, i, e);
    }
    if (!ways) result.blocked.add(i);
    if (transitions > limit * 12.5) break;
  }
  for (const i of result.escapes)
    for (const before of nodes[i].back) result.escapes.add(before);
  return result;
}

/**
 * Explores a game from its starts: named starts, or the first line without
 * any, events and scheduled lines. Small stories are searched completely.
 * For larger ones it adds proofs, and says what stays open.
 */
export function simulate(
  g: Game,
  limit = 8000,
  complete = limit,
  say: Say = english,
) {
  const s = compile(g);
  const label = (line: number) => g.lines[line];
  const full = search(s, complete, "all"),
    whole = full.complete;
  const searches = [full];
  let proof: Proof | undefined;
  if (!whole) {
    searches.push(search(s, limit, "rough"));
    try {
      proof = prove(s, limit);
    } catch {
      // Numbers that cannot be grouped safely. The searches still count.
    }
  }
  const reached = {
    lines: new Set(searches.flatMap((x) => [...x.lines])),
    edges: new Set(searches.flatMap((x) => [...x.edges])),
    starts: new Set(searches.flatMap((x) => [...x.starts])),
  };
  const ended = "\n",
    word = {
      go: say(message("Continue")),
      start: say(message("Start")),
      end: say(message("End")),
      after: " · " + say(message("then")) + " ",
      line: say(message("Line")),
      choice: say(message("Choice")),
      ending: say(message("Ending")),
    };
  /** The choices that lead to a state, across conversations. */
  function trace({ nodes }: Search, index: number, last?: string) {
    const path = last === undefined ? [] : [last || word.end];
    for (let at = index; ; at = nodes[at].parent) {
      const { line, edge, parent } = nodes[at];
      if (path.length >= 100) {
        path.push("…");
        break;
      }
      if (parent < 0) break;
      if (edge && line >= 0)
        path.push(g.lines[edge.line].choices[edge.at].text || word.go);
      else if (line >= 0) path.push(label(line).text || word.start);
      else {
        if (path.length) path.push(ended);
        if (edge)
          path.push(g.lines[edge.line].choices[edge.at].text || word.end);
      }
    }
    return path.reverse().join(" → ").replaceAll(` → ${ended} → `, word.after);
  }
  /** Why a player is stuck here, if so. Earlier steps make no difference. */
  function trap(x: Search, i: number) {
    const { line, world, start } = x.nodes[i];
    if (line < 0) return;
    const same = whole ? full.worlds.get(full.key(line, world))! : i,
      from = whole ? full : x;
    if (from.blocked.has(same)) return say(message("No eligible choices"));
    if (from.escapes.has(same)) return;
    if (whole || proof?.doomed(start, line, world))
      return say(message("No path to an ending"));
  }
  const locks: {
    at: string;
    values: Record<string, number>;
    kind: string;
    path: string;
    /** Found only by playing a conversation more than once. */
    again: boolean;
  }[] = [];
  const counted = new Set<string>(),
    first = new Set<number>(),
    second = new Set<number>();
  function count(x: Search, again: boolean) {
    x.nodes.forEach((node, i) => {
      const kind = trap(x, i),
        name = full.key(node.line, node.world);
      if (!kind || counted.has(name)) return;
      counted.add(name);
      (again ? second : first).add(node.start);
      if (again) repeated++;
      else dead++;
      if (locks.length < 40)
        locks.push({
          at: g.lines[node.line].id,
          values: Object.fromEntries(
            g.variables.map((v, k) => [v.id, node.world.values[k]]),
          ),
          kind,
          path: trace(x, i),
          again,
        });
    });
  }
  let dead = 0,
    repeated = 0;
  // A game may never repeat a conversation, so tell those traps apart.
  let once: Search | undefined;
  if (searches.some((x) => x.nodes.some((_, i) => trap(x, i)))) {
    once = search(s, limit, "once");
    count(once, false);
    for (const x of searches) count(x, true);
  }
  const endings = new Map<string, string>();
  for (const x of searches)
    for (const [name, { index, last }] of x.endings)
      if (!endings.has(name)) endings.set(name, trace(x, index, last));

  const missing = g.lines.flatMap((l, i) => [
    ...(reached.lines.has(i)
      ? []
      : [
          {
            id: l.id,
            label:
              (l.choices.length ? word.line : word.ending) + " · " + l.text,
            certain: whole || (!!proof && !proof.lines.has(i)),
          },
        ]),
    ...s.edges[i].flatMap((e) =>
      reached.edges.has(e)
        ? []
        : [
            {
              id: l.id,
              label:
                (l.choices[e.at].target ? word.choice : word.ending) +
                " · " +
                l.choices[e.at].text,
              certain: whole || e.broken || (!!proof && !proof.edges.has(e)),
            },
          ],
    ),
  ]);
  const all = s.edges.flat();
  const quests = g.quests.flatMap((q, i) => {
    const ways = all.filter((e) => e.quest === i && !e.broken);
    if (ways.some((e) => reached.edges.has(e))) return [];
    return [
      {
        title: q.title,
        certain: whole || ways.every((e) => !!proof && !proof.edges.has(e)),
      },
    ];
  });
  const starts = s.starts.map((i) => ({
    id: g.lines[i].id,
    /** False when nothing in the story ever meets its requirements. */
    possible: reached.starts.has(i),
    certain:
      whole || reached.starts.has(i) || (!!proof && !proof.starts.has(i)),
    /** Whether it is known if a player can get stuck in it. */
    settled:
      first.has(i) ||
      (whole
        ? !second.has(i) || !!once?.complete
        : !!proof && (proof.safe.has(i) || !proof.starts.has(i))),
  }));
  return {
    states: full.nodes.filter((n) => n.line >= 0).length,
    /** Something below is not certain. */
    truncated:
      starts.some((x) => !x.certain || !x.settled) ||
      missing.some((x) => !x.certain) ||
      quests.some((x) => !x.certain),
    /** Places where a player gets stuck. */
    dead,
    /** The same, but only when some conversation is played more than once. */
    repeated,
    locks,
    endings: [...endings.values()],
    missing,
    quests: quests.map((q) => q.title),
    starts,
    /** Checked by the story but never changed by it. The game may set them. */
    outside: g.variables
      .filter(
        (_, i) =>
          s.tested.has(i) && !all.some((e) => e.changes.some((c) => c.v === i)),
      )
      .map((v) => v.title),
  };
}

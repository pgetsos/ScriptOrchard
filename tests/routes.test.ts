import { test } from "node:test";
import assert from "node:assert/strict";
import type { Condition, Game } from "../shared/model.ts";
import {
  advance,
  available,
  choice,
  freshGame,
  line,
  meets,
  start,
  type State,
} from "../shared/game.ts";
import { narrativeReport } from "../shared/narrative.ts";
import { prove } from "../shared/reach.ts";
import { simulate } from "../shared/simulate.ts";
import { compile } from "../shared/story.ts";
import { random } from "./random.ts";

/** Too many decimals to count in whole steps. */
const uneven = 1.23456789;
function randomGame(seed: number, size = 0): Game {
  const { below: r, pick } = random(seed);
  const any = pick([1, 1, 1, 0.1, 0.25, uneven]);
  const unit = size || any;
  const g = freshGame();
  g.variables = Array.from({ length: 1 + r(3) }, (_, i) => ({
    id: "v" + i,
    title: "V" + i,
    kind: "Number",
    character: "",
    initial: pick([0, 0, 0, 1, 2]) * unit,
  }));
  const comparison = () => ({
    variable: r(40) ? pick(g.variables).id : "gone",
    op: pick(["=", "!=", ">", "<", ">=", "<="] as const),
    value: (r(6) - 1) * unit,
  });
  const rules = (chance: number): Condition[] =>
    r(chance)
      ? []
      : Array.from({ length: 1 + r(2) }, () =>
          r(4) ? comparison() : { any: [comparison(), comparison()] },
        );
  const effects = (chance: number) =>
    r(chance)
      ? []
      : Array.from({ length: 1 + r(2) }, () => ({
          variable: r(60) ? pick(g.variables).id : "gone",
          op: pick(["add", "add", "add", "set"] as const),
          value: (r(5) - (r(3) ? 0 : 2)) * unit,
        }));
  g.quests = Array.from({ length: r(4) }, (_, i) => ({
    id: "q" + i,
    title: "Q" + i,
    objectives: "",
    requirements: "",
    rewards: "",
    dependencies: i && r(3) ? ["q" + (i - 1)] : [],
    conditions: rules(4),
    effects: effects(2),
    failure: rules(2),
    steps: r(3)
      ? []
      : [
          {
            id: "s" + i,
            title: "Step",
            optional: !r(3),
            conditions: rules(2),
          },
        ],
  }));
  g.lines = Array.from({ length: 2 + r(5) }, (_, i) => ({
    ...line(""),
    id: "l" + i,
    text: "Line " + i,
    entry: r(3) ? undefined : "start " + i,
    trigger: r(8) ? undefined : "event " + i,
    requirements: rules(3),
  }));
  for (const l of g.lines)
    l.choices = Array.from({ length: r(4) }, (_, i) => ({
      ...choice(),
      id: l.id + "c" + i,
      text: "Choice " + i,
      target: r(4) ? pick(g.lines).id : r(20) ? "" : "gone",
      quest: g.quests.length && !r(3) ? pick(g.quests).id : "",
      conditions: rules(3),
      effects: effects(2),
    }));
  if (!r(8))
    g.schedule = [
      {
        id: "x",
        npc: "",
        place: "",
        from: 0,
        until: 1,
        line: pick(g.lines).id,
      },
    ];
  return g;
}

/**
 * Plays every route with the rules of the game itself, up to a limit. "Once"
 * never plays a conversation twice.
 */
function brute(g: Game, limit: number, once = false) {
  const named = g.lines.filter((l) => l.entry?.trim());
  const starts = new Set([
    ...(named.length ? named : g.lines.slice(0, 1)).map((l) => l.id),
    ...g.lines.filter((l) => l.trigger?.trim()).map((l) => l.id),
    ...(g.schedule ?? []).map((x) => x.line),
  ]);
  const opening =
    named.length ||
    g.lines[0].trigger ||
    g.schedule?.some((x) => x.line === g.lines[0].id)
      ? ""
      : g.lines[0].id;
  const byId = new Map(g.lines.map((l) => [l.id, l]));
  type Played = State & { used?: string[] };
  const key = (s: Played) =>
    [
      s.at,
      s.used?.toSorted(),
      ...Object.values(s.values).map((n) => Number(n.toPrecision(12))),
      ...g.quests.map((q) =>
        s.done.includes(q.id) ? "d" : s.failed?.includes(q.id) ? "f" : "o",
      ),
    ].join("|");
  const states: Played[] = [],
    seen = new Map<string, number>(),
    back: number[][] = [],
    ahead: number[][] = [];
  let whole = true;
  const push = (s: Played, from?: number) => {
    const name = key(s);
    let i = seen.get(name);
    if (i === undefined) {
      if (states.length >= limit) {
        whole = false;
        return;
      }
      i = states.push({ ...s, log: [] }) - 1;
      seen.set(name, i);
      back[i] = [];
      ahead[i] = [];
    }
    if (from !== undefined) {
      back[i].push(from);
      ahead[from].push(i);
    }
  };
  const reached = new Set<string>(),
    entered = new Set<string>(),
    done = new Set<string>();
  const blocked = new Set<number>(),
    entries: { at: string; state: number }[] = [];
  const out = new Set<number>();
  push({ ...start(g), at: "" });
  for (let i = 0; i < states.length; i++) {
    const s = states[i];
    if (!s.at) {
      for (const at of starts)
        if (
          !s.used?.includes(at) &&
          // The opening of a story without start names begins the game.
          (i === 0 || at !== opening) &&
          meets(s, byId.get(at)!.requirements ?? [])
        ) {
          entered.add(at);
          const next = { ...s, at };
          if (once) next.used = [...(s.used ?? []), at];
          push(next);
          const state = seen.get(key(next));
          if (state !== undefined) entries.push({ at, state });
        }
      continue;
    }
    reached.add(s.at);
    const { choices } = byId.get(s.at)!;
    if (!choices.length) {
      out.add(i);
      push({ ...s, at: "" });
    }
    if (choices.length && !choices.some((c) => available(g, s, c)))
      blocked.add(i);
    for (const c of choices) {
      if (!available(g, s, c)) continue;
      reached.add(c.id);
      if (c.quest) done.add(c.quest);
      if (!c.target) out.add(i);
      push({ ...advance(g, s, c), used: s.used }, c.target ? i : undefined);
    }
  }
  for (const i of out) for (const before of back[i]) out.add(before);
  return {
    whole,
    /** States without any choice left. Known even when the rest is not. */
    blocked: blocked.size,
    starts,
    entered,
    reached,
    done,
    stuck: states.flatMap((s, i) => (s.at && !out.has(i) ? [s] : [])),
    /** Every state of the conversations that begin with this line. */
    from(id: string) {
      const inside = new Set(
        entries.flatMap((e) => (e.at === id ? [e.state] : [])),
      );
      for (const i of inside) for (const next of ahead[i]) inside.add(next);
      const list = [...inside];
      return {
        blocked: list.filter((i) => blocked.has(i)).length,
        trapped: list.filter((i) => !out.has(i)).length,
        states: list.map((i) => ({ state: states[i], trapped: !out.has(i) })),
      };
    },
  };
}

const ids = (g: Game) =>
  g.lines.flatMap((l) => [l.id, ...l.choices.map((c) => c.id)]);
/** The lines and choices a report calls not reached. */
function unreached(g: Game, report: ReturnType<typeof simulate>) {
  return new Map(
    report.missing.map((x) => {
      const l = g.lines.find((l) => l.id === x.id)!;
      const text = x.label.split(" · ")[1];
      return [l.choices.find((c) => c.text === text)?.id ?? l.id, x.certain];
    }),
  );
}

// ROUTE_GAMES=20000 checks many more games. FIRST_GAME starts elsewhere.
const games = Number(process.env.ROUTE_GAMES) || 400,
  first = Number(process.env.FIRST_GAME) || 1;
for (const [name, limit] of [
  ["a complete search", 8000],
  ["a search that is cut short", 12],
  ["a search that stops at once", 1],
] as const)
  test("Route checks agree with playing every route: " + name, () => {
    let finished = 0,
      proven = 0,
      settled = 0;
    for (let seed = first; seed < first + games; seed++) {
      const g = randomGame(seed);
      const real = brute(g, 1500),
        single = brute(g, 1500, true);
      const report = simulate(g, limit === 8000 ? limit : 400, limit);
      const say = (text: string) => `Game ${seed}: ${text}`;
      const missing = unreached(g, report);
      for (const id of ids(g)) {
        const certain = missing.get(id);
        if (real.reached.has(id))
          assert.notEqual(certain, true, say(id + " can be reached"));
        else if (real.whole) {
          assert.notEqual(certain, undefined, say(id + " is never reached"));
          if (certain) proven++;
        }
      }
      for (const x of report.starts) {
        if (real.entered.has(x.id))
          assert.ok(x.possible || !x.certain, say(x.id + " can start"));
        else if (real.whole)
          assert.equal(x.possible, false, say(x.id + " never starts"));
      }
      if (real.whole)
        assert.equal(report.starts.length, real.starts.size, say("starts"));
      for (const q of real.whole ? g.quests : [])
        if (!real.done.has(q.id))
          assert.ok(report.quests.includes(q.title), say(q.id));
      if (!report.truncated) {
        finished++;
        for (const q of g.quests)
          if (real.done.has(q.id))
            assert.ok(!report.quests.includes(q.title), say(q.id));
        // Nobody can get stuck in a story the report calls fine.
        const traps = report.dead + report.repeated;
        if (single.blocked) assert.ok(report.dead, say("a dead end is missed"));
        if (real.blocked) assert.ok(traps, say("a repeated one is missed"));
        if (single.whole)
          assert.equal(report.dead > 0, single.stuck.length > 0, say("traps"));
        if (real.whole)
          assert.equal(traps > 0, real.stuck.length > 0, say("all traps"));
      }
      if (real.whole) {
        for (const lock of report.locks)
          assert.ok(
            (lock.again ? real : single).stuck.some(
              (s) =>
                s.at === lock.at &&
                g.variables.every(
                  (v) => Math.abs(s.values[v.id] - lock.values[v.id]) < 1e-6,
                ),
            ) || !single.whole,
            say("trap at " + lock.at + " is real"),
          );
        if (report.starts.every((x) => x.settled) && single.stuck.length)
          assert.ok(report.dead, say("a trap was missed"));
        settled++;
      }
    }
    // The comparison is worth nothing if most reports leave things open.
    assert.ok(finished > games * 0.9, `Only ${finished} finished`);
    assert.ok(proven > games && settled > games / 2);
  });

test("What the proofs rule out never happens in the game", () => {
  let lines = 0,
    safe = 0,
    doomed = 0;
  for (let seed = first; seed < first + games; seed++) {
    const g = randomGame(seed, seed % 2 ? 0 : uneven);
    const real = brute(g, 1500);
    const story = compile(g);
    const proof = prove(story, 400);
    assert.ok(proof);
    const say = (text: string) => `Game ${seed}: ${text}`;
    const at = new Map(g.lines.map((l, i) => [l.id, i]));
    g.lines.forEach((l, i) => {
      if (real.reached.has(l.id))
        assert.ok(proof.lines.has(i), say(l.id + " can be reached"));
      else if (!proof.lines.has(i)) lines++;
      if (real.entered.has(l.id))
        assert.ok(proof.starts.has(i), say(l.id + " can start"));
      for (const e of story.edges[i])
        if (real.reached.has(l.choices[e.at].id))
          assert.ok(proof.edges.has(e), say(l.choices[e.at].id));
    });
    // What each start leads to, on its own.
    for (const id of real.entered) {
      const i = at.get(id)!;
      const stuck = real.from(id);
      if (proof.safe.has(i)) {
        assert.equal(stuck.blocked, 0, say(id + " has a dead end"));
        if (real.whole) assert.equal(stuck.trapped, 0, say(id + " can trap"));
        safe++;
      }
      if (!real.whole) continue;
      for (const { state, trapped } of stuck.states) {
        const world = {
          values: g.variables.map((v) => state.values[v.id]),
          quests: g.quests.map((q) =>
            state.done.includes(q.id)
              ? 1
              : state.failed?.includes(q.id)
                ? 2
                : 0,
          ),
        };
        if (!proof.doomed(i, at.get(state.at)!, world)) continue;
        assert.ok(trapped, say(state.at + " has a way out"));
        doomed++;
      }
    }
  }
  assert.ok(lines > games / 4, `Only ${lines} lines ruled out`);
  assert.ok(safe > games / 4, `Only ${safe} starts proven safe`);
  assert.ok(doomed > games / 4, `Only ${doomed} traps proven`);
});

/** One line that says yes for ever, and what the story asks of the number. */
function counter(effects: Game["lines"][number]["choices"][number]["effects"]) {
  const g = freshGame();
  const [hub, prize] = [
    { ...line(""), id: "hub", text: "Hub", entry: "hub" },
    { ...line(""), id: "prize", text: "Prize" },
  ];
  g.variables = [
    { id: "x", title: "Coins", kind: "Number", character: "", initial: 0 },
  ];
  hub.choices = [
    { ...choice(), text: "Work", target: "hub", effects },
    {
      ...choice(),
      text: "Buy",
      target: "prize",
      conditions: [{ variable: "x", op: ">=", value: 300 }],
    },
  ];
  g.lines = [hub, prize];
  return g;
}
test("A choice that adds 1 for ever does not use up the search", () => {
  const add = (value: number) => [{ variable: "x", op: "add" as const, value }];
  const up = simulate(counter(add(1)));
  assert.equal(up.truncated, false);
  assert.equal(up.dead, 0);
  assert.equal(up.missing.length, 0);
  assert.ok(up.states < 400);
  // Skips over the only amount that fits.
  const g = counter(add(7));
  g.lines[0].choices[1].conditions = [{ variable: "x", op: "=", value: 300 }];
  const skips = simulate(g);
  assert.equal(skips.truncated, false);
  assert.deepEqual(
    skips.missing.map((x) => x.certain),
    [true, true],
  );
  assert.ok(skips.dead);
});
test("A conversation that needs an earlier one is not a blocked start", () => {
  const g = counter([{ variable: "x", op: "set", value: 300 }]);
  const gate = { ...line(""), id: "later", text: "Later", entry: "later" };
  gate.requirements = [{ variable: "x", op: ">", value: 0 }];
  g.lines.push(gate);
  const fine = narrativeReport(g);
  assert.deepEqual(fine.references, []);
  assert.equal(fine.passed, true);
  gate.requirements = [{ variable: "x", op: ">", value: 300 }];
  const never = narrativeReport(g);
  assert.deepEqual(never.references, ["Blocked start · later"]);
  assert.equal(never.passed, false);
});
test("A choice that may be locked is not a sure way out", () => {
  const add = (n: number) => [
    { variable: "x", op: "add" as const, value: uneven * n },
  ];
  const g = counter(add(1));
  g.lines[0].choices.pop();
  g.lines[0].choices[0].target = "door";
  g.lines[0].requirements = [{ variable: "x", op: "=", value: 0 }];
  g.lines.push({ ...line(""), id: "door", text: "Door" });
  g.lines[2].choices = [{ ...choice(), target: "prize", effects: add(2) }];
  g.lines[1].requirements = [{ variable: "x", op: "<", value: uneven * 2.5 }];
  const proof = prove(compile(g), 400);
  assert.equal(proof?.safe.size, 0);
  assert.equal(simulate(g).dead, 2);
});
test("Traps on a second visit are told apart", () => {
  const g = counter([{ variable: "x", op: "set", value: 1 }]);
  const [hub] = g.lines;
  hub.choices[0].target = "prize";
  hub.choices[0].conditions = [{ variable: "x", op: "=", value: 0 }];
  hub.choices.pop();
  const visits = simulate(g);
  assert.deepEqual([visits.dead, visits.repeated], [0, 1]);
  assert.equal(visits.locks[0].path, "Hub → Work · then Hub");
  assert.equal(narrativeReport(g).passed, true);
  // Another conversation that uses it up is a trap on the first visit.
  g.lines.push({ ...line(""), id: "thief", text: "Thief", entry: "thief" });
  g.lines[2].choices = [{ ...hub.choices[0], id: "t", target: "" }];
  assert.ok(simulate(g).dead);
  assert.equal(narrativeReport(g).passed, false);
  // A story without start names begins once.
  g.lines.pop();
  hub.entry = undefined;
  assert.equal(simulate(g).repeated, 0);
});
test("Events and scheduled lines can start a conversation", () => {
  const g = counter([]);
  g.lines[0].choices = [];
  g.lines[1].trigger = "door_opened";
  g.lines.push({ ...line(""), id: "noon", text: "Noon" });
  g.schedule = [
    { id: "s", npc: "", place: "", from: 12, until: 13, line: "noon" },
  ];
  assert.deepEqual(simulate(g).missing, []);
});
test("Many independent flags stay within the search limit", () => {
  const g = freshGame();
  const hub = { ...line(""), id: "hub", text: "Hub", entry: "hub" };
  g.lines = [hub];
  hub.choices = [{ ...choice(), text: "Leave" }];
  for (let i = 0; i < 40; i++) {
    const id = "f" + i;
    g.variables.push({
      id,
      title: id,
      kind: "Flag",
      character: "",
      initial: 0,
    });
    g.lines.push({ ...line(""), id: "l" + i, text: "Room " + i });
    hub.choices.push({
      ...choice(),
      text: "Go " + i,
      target: "l" + i,
      conditions: [{ variable: id, op: "=", value: 0 }],
      effects: [{ variable: id, op: "set", value: 1 }],
    });
  }
  g.lines.push({ ...line(""), id: "never", text: "Never", entry: "never" });
  g.lines.at(-1)!.requirements = [{ variable: "f0", op: ">", value: 1 }];
  const report = simulate(g);
  assert.deepEqual(
    report.missing.map((x) => [x.id, x.certain]),
    [["never", true]],
  );
  assert.equal(report.dead, 0);
});

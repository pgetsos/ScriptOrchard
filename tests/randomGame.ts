import { choice, freshGame, line } from "../shared/game.ts";
import type { Condition, Game } from "../shared/model.ts";
import { random } from "./random.ts";

/** Too many decimals to count in whole steps. */
export const uneven = 1.23456789;
/** A small game with random rules, quests and links, some of them broken. */
export function randomGame(seed: number, size = 0): Game {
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
/** As randomGame, with lines that follow each other without a choice. */
export function gameWithHandoffs(seed: number): Game {
  const g = randomGame(seed);
  const r = random(seed + 1e6);
  for (const l of g.lines) {
    if (r.chance(0.3)) l.choices.length = Math.min(1, l.choices.length);
    if (l.choices.length === 1 && r.chance(0.6)) l.choices[0].auto = true;
    else if (l.choices.length === 1 && r.chance(0.2))
      Object.assign(l.choices[0], {
        text: "Continue",
        conditions: [],
        effects: [],
        quest: "",
      });
    // Two lines can answer the same event.
    if (r.chance(0.2)) l.trigger = "bell";
  }
  return g;
}

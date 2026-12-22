import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CARD,
  WHOLE,
  cardAt,
  cardHeight,
  drawn,
  layout,
  route,
  sameLayout,
  shift,
  type Box,
} from "../src/chart.ts";
import {
  lineIn,
  openings,
  rootOf,
  sameShape,
  shapeOf,
} from "../src/game/shape.ts";
import { choice, freshGame, line } from "../shared/game.ts";
import { gameSchema } from "../shared/schema.ts";
import type { Game } from "../shared/model.ts";

const chain = (count: number): Box[] =>
  layout(
    Array.from({ length: count }, (_, i) => ({
      id: String(i),
      label: "",
      sub: "",
      links: [{ id: "to" + i, text: "", target: String(i + 1) }],
    })),
    ["0"],
  );
const window = (left: number) => ({
  left,
  right: left + 1000,
  top: 0,
  bottom: 600,
});

test("Only cards in view are drawn, and Tab still goes through all of them", () => {
  const boxes = chain(1000);
  const ids = (active?: string, keep: string[] = []) =>
    drawn(boxes, window(200_000), active, keep).cards.map((b) => Number(b.id));
  const near = ids();
  assert.equal(near[0], 0);
  assert.equal(near.at(-1), 999);
  assert.ok(near.length < 8, String(near));
  for (const b of boxes)
    assert.equal(
      near.includes(Number(b.id)),
      ["0", "999"].includes(b.id) || (b.x < 201_000 && b.x + CARD > 200_000),
      b.id,
    );
  // The active card has both neighbours, so the focus can go either way.
  for (const n of [30, 31, 32]) assert.ok(ids("31").includes(n));
  assert.ok(ids(undefined, ["700"]).includes(700));
  assert.equal(drawn(boxes, window(200_000), undefined, []).far, false);

  // Too many cards to read at once.
  const all = { left: 0, top: 0, right: 1e7, bottom: 1e7 };
  const far = drawn(boxes, all, "31", []);
  assert.equal(far.far, true);
  assert.deepEqual(
    far.cards.map((b) => b.id),
    ["0", "30", "31", "32", "999"],
  );
  // A chart of ordinary size is always complete.
  assert.equal(
    drawn(boxes.slice(0, WHOLE), window(200_000), undefined, []).cards.length,
    WHOLE,
  );
});

test("An arrow is drawn wherever it passes through the view", () => {
  const spots = [0, 300, 900, 2000].flatMap((x) =>
    [40, 700, 1500].map((y) => ({ x, y })),
  );
  for (const a of spots)
    for (const b of spots)
      for (const row of [0, 2]) {
        const arrow = route(a, row, b);
        // The ends of every curve, and points along it.
        const n = arrow
          .path()
          .match(/-?[\d.]+/g)!
          .map(Number);
        const curves = [n.slice(0, 8)];
        if (n.length > 8)
          curves.push(n.slice(6, 10).concat(n.slice(8, 10)), n.slice(8, 16));
        for (const c of curves)
          for (let t = 0; t <= 1; t += 0.05) {
            const u = 1 - t;
            const at = (k: number) =>
              c.length === 8
                ? u ** 3 * c[k] +
                  3 * u * u * t * c[k + 2] +
                  3 * u * t * t * c[k + 4] +
                  t ** 3 * c[k + 6]
                : u * c[k] + t * c[k + 2];
            const spot = {
              left: at(0) - 1,
              right: at(0) + 1,
              top: at(1) - 1,
              bottom: at(1) + 1,
            };
            assert.ok(arrow.crosses(spot), JSON.stringify([a, b, row, t]));
          }
      }
  assert.equal(
    route({ x: 0, y: 0 }, 0, { x: 500, y: 0 }).crosses(window(5000)),
    false,
  );
});

test("A place in the chart belongs to the card on top", () => {
  const h = cardHeight(0);
  const card = (id: string, x: number): Box => ({
    id,
    label: "",
    sub: "",
    links: [],
    x,
    y: 0,
    h,
  });
  const boxes = [card("a", 0), card("b", 100)];
  assert.equal(cardAt(boxes, { x: 50, y: 10 })?.id, "a");
  assert.equal(cardAt(boxes, { x: 150, y: 10 })?.id, "b");
  assert.equal(cardAt(boxes, { x: 150, y: h + 1 }), undefined);
});

test("The last card of a very long chain can be moved a little", () => {
  const last = chain(5000).at(-1)!;
  const moved = shift([last], 20, 40).get(last.id)!;
  assert.deepEqual(moved, { x: last.x + 20, y: last.y + 40 });
  const g = freshGame();
  g.lines.push({ ...line("scene"), position: moved });
  assert.equal(gameSchema.safeParse(g).success, true);
});

test("Cards are placed again when they move or change links, not when edited", () => {
  const card = () => ({
    id: "a",
    label: "Ada",
    sub: "Hello",
    position: { x: 1, y: 2 },
    links: [{ id: "c", text: "Go", target: "b" }],
  });
  const same = (change: (copy: ReturnType<typeof card>) => void) => {
    const copy = card();
    change(copy);
    return sameLayout([card()], [copy]);
  };
  const edits = [
    same((c) => (c.sub = "New")),
    same((c) => (c.links[0].text = "New")),
  ];
  assert.deepEqual(edits, [true, true]);
  const moves = [
    same((c) => (c.position.x = 5)),
    same((c) => (c.position.y = 5)),
    same((c) => delete (c as { position?: object }).position),
    same((c) => (c.links[0].target = "")),
    same((c) => (c.links[0].id = "d")),
    same((c) => c.links.pop()),
    same((c) => (c.id = "z")),
  ];
  assert.ok(moves.every((kept) => !kept));
  assert.equal(sameLayout([card()], []), false);
});

test("The structure of a story survives new wording, not new links", () => {
  const g = freshGame();
  g.lines = [line("a"), line("a"), line("a")];
  g.lines[0].choices.push({ ...choice(), target: g.lines[1].id });
  const same = (change: (copy: Game) => void) => {
    const copy = structuredClone(g);
    change(copy);
    return sameShape(g, copy);
  };
  assert.equal(
    same((x) => (x.lines[1].text = "New")),
    true,
  );
  assert.equal(
    same((x) => (x.lines[0].choices[0].text = "New")),
    true,
  );
  assert.equal(
    same((x) => (x.lines[0].choices[0].target = "")),
    false,
  );
  assert.equal(
    same((x) => x.lines[1].choices.push(choice())),
    false,
  );
  assert.equal(
    same((x) => x.lines.pop()),
    false,
  );
  assert.equal(
    same((x) => x.lines.reverse()),
    false,
  );
  // Lines come from the newest version, not from the one that was compared.
  const next = structuredClone(g);
  next.lines[1].text = "New";
  assert.equal(lineIn(next, shapeOf(g), g.lines[1].id)!.text, "New");
  assert.equal(lineIn(next, shapeOf(g), "gone"), undefined);
});

test("Every line belongs to the first conversation that reaches it", () => {
  let seed = 7;
  const pick = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  for (let round = 0; round < 500; round++) {
    const g = freshGame();
    const count = 1 + pick(9);
    g.lines = Array.from({ length: count }, (_, i) => ({
      ...line("s"),
      id: "l" + i,
      choices: Array.from({ length: pick(3) }, () => ({
        ...choice(),
        target: ["", "gone", "l" + pick(count), "l" + pick(count)][pick(4)],
      })),
    }));
    const shape = shapeOf(g);
    const reach = (from: string) => {
      const seen = new Set<string>([from]);
      for (const id of seen)
        for (const c of g.lines.find((l) => l.id === id)!.choices)
          if (g.lines.some((l) => l.id === c.target)) seen.add(c.target);
      return seen;
    };
    const heads = g.lines
      .map((l) => l.id)
      .filter(
        (id) => !g.lines.some((l) => l.choices.some((c) => c.target === id)),
      );
    const roots = openings(shape);
    assert.equal(roots.size, count);
    for (const { id } of g.lines) {
      const above = heads.filter((h) => reach(h).has(id));
      // A shared line or a closed loop has no single opening.
      assert.equal(rootOf(shape, id), above.length === 1 ? above[0] : id);
      if (above.length) assert.equal(roots.get(id), above[0]);
      else assert.ok(reach(roots.get(id)!).has(id));
    }
  }
});

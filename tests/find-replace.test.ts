import assert from "node:assert/strict";
import test from "node:test";
import { updateCast } from "../shared/conversations.ts";
import { reconcile } from "../shared/merge.ts";
import type { Project } from "../shared/model.ts";
import { stored } from "../shared/schema.ts";
import {
  carryOut,
  corpus,
  countPicked,
  everything,
  finish,
  isPicked,
  planning,
  search,
  searching,
  toggle,
  type FindOptions,
  type Selection,
} from "../src/find.ts";
import { fields, kinds, leftAlone, type Kind } from "../src/places.ts";
import { random, type Random } from "./random.ts";
import { build, livePaths, texts } from "./schema-walk.ts";

const words =
  "Anna anna Annabel Ann annal tide harbour Άννα Анна 東京 naïve Ann's".split(
    " ",
  );
const phrase = (r: Random) =>
  Array.from({ length: 1 + r.below(7) }, () => r.pick(words)).join(
    r.pick([" ", " ", ", ", "\n"]),
  );
/** A scene as the editor stores it, with names across formatting. */
function html(r: Random) {
  const inline = () =>
    r.pick([
      () => phrase(r),
      () => "<em>An</em>na ",
      () => "<strong>" + phrase(r) + "</strong> &amp; ",
      () => `<span data-codex="Anna" class="reference">Anna</span> `,
      () => `<a href="https://example.org/Anna">Ann</a>a `,
      () => "x &lt;Anna&gt; y<br>",
      () => "<!-- Anna -->",
    ])();
  const block = (): string => {
    const text = Array.from({ length: r.below(5) }, inline).join("");
    return r.pick([
      `<p>${text}</p>`,
      `<p style="text-align: center">${text}</p>`,
      `<h2>${text}</h2>`,
      `<ul><li><p>${text}</p></li><li><p>Anna</p></li></ul>`,
      `<blockquote><p>${text}</p></blockquote><hr>`,
      `<table><tbody><tr><td><p>${text}</p></td></tr></tbody></table>`,
    ]);
  };
  return Array.from({ length: 1 + r.below(4) }, block).join("");
}
/** A project with every field of the schema, and names in all of them. */
function sample(r: Random): Project {
  let n = 0;
  const p = build({
    text(path, limited) {
      const own = "-Anna-" + ++n;
      if (path.endsWith("imageId")) return crypto.randomUUID();
      if (/(^|\.)(id|dependsOn)$/.test(path)) return "id" + own;
      if (path.endsWith("relationshipHistory.scene")) return "scene" + own;
      if (path.endsWith(".key") && limited) return "anna_" + n;
      if (path === "language") return "en";
      if (path === "deadline") return "";
      if (limited && /audio|portrait|cover$/.test(path)) return "media:x" + own;
      if (path.endsWith("isbn")) return "Anna 978";
      if (path.includes("presets.")) return "Anna " + n;
      if (path.endsWith(".entry")) return "Anna starts " + n;
      return phrase(r);
    },
    number: () => r.below(40),
    boolean: (path) => !path.endsWith("html") && r.chance(0.5),
    many: (path) => (/^(acts|trash)$/.test(path) ? 1 : r.below(3) || 1),
    keep: () => r.chance(0.8),
    pick: r.pick,
  });
  const rich = (x: any) => {
    if (!x || typeof x !== "object") return;
    if (typeof x.body === "string" && "html" in x && r.chance(0.8)) {
      x.body = html(r);
      x.html = true;
    }
    Object.values(x).forEach(rich);
  };
  rich(p);
  for (const l of p.game?.lines ?? [])
    for (const x of [l, ...l.choices])
      // Half of the translations are up to date.
      for (const lang of Object.keys(x.translatedFrom ?? {}))
        if (r.chance(0.5)) x.translatedFrom[lang] = x.text;
  const checked = stored.safeParse(p);
  assert.ok(checked.success, String(checked.error));
  return p;
}
const queries: [string, FindOptions, string][] = [
  ["Anna", {}, "Eve"],
  ["Anna", { matchCase: true, wholeWord: true }, "Eve"],
  ["ann", {}, ""],
  ["Anna", { matchCase: true }, "R&D <b>"],
  ["Άννα", { wholeWord: true }, "Εύα"],
  ["(\\p{L}+) tide", { regex: true }, "$1-$1"],
  ["a+", { regex: true, matchCase: true }, "[$&]"],
  ["anna_(\\d+)", { regex: true, matchCase: true }, "eve_$1"],
  ["anna_\\d+", { regex: true, matchCase: true }, "eve"],
];
const alone = new Set(Object.values(leftAlone).flat());
const followers = /(^|\.)(comments\.quote|translatedFrom\.\*)$/;

test("the number shown is the number replaced, and nothing else changes", () => {
  let replaced = 0,
    refused = 0,
    partial = 0;
  for (let seed = 1; seed <= 400; seed++) {
    const r = random(seed);
    const before = sample(r);
    const [query, options, replacement] = r.pick(queries);
    const chosen = new Set<Kind>(
      r.chance(0.3) ? kinds : kinds.filter(() => r.chance(0.4)),
    );
    const found = finish(
      searching(corpus(before), query, options, {
        limit: Infinity,
        kinds: chosen,
      }),
    );
    assert.equal(found.matches.length, found.total);
    assert.equal(
      found.total,
      [...chosen].reduce((n, kind) => n + (found.counts[kind] ?? 0), 0),
    );
    // Everything, everything but some, or only some.
    let selection: Selection = everything;
    if (r.chance(0.6)) {
      selection = { all: r.chance(0.5), except: new Set() };
      for (const m of found.matches)
        if (r.chance(0.3)) selection = toggle(selection, m.id);
    }
    const shown = countPicked(selection, found.total);
    assert.equal(
      shown,
      found.matches.filter((m) => isPicked(selection, m.id)).length,
    );

    const after = structuredClone(before);
    const plan = finish(
      planning(before, query, options, replacement, {
        selection,
        filter: (f) => chosen.has(f.kind),
      }),
    );
    assert.deepEqual(carryOut(before, plan, true), {
      count: plan.count,
      skipped: 0,
    });
    const result = carryOut(after, plan);
    const note = "seed " + seed;
    assert.equal(result.skipped, 0, note);
    assert.equal(result.count + plan.refused, shown, note);
    replaced += result.count;
    refused += plan.refused;
    if (!selection.all || selection.except.size) partial++;

    // Texts of other groups, IDs, references and media are the same.
    const now = new Map(texts(after).map((t) => [t.at, t.value]));
    const old = texts(before);
    assert.equal(now.size, old.length, note);
    for (const { path, value, at } of old)
      if (
        now.get(at) !== value &&
        livePaths(path).some((p) => alone.has(p)) &&
        !followers.test(path)
      )
        assert.fail(note + ": " + at + " changed");
    const values = (p: Project) =>
      fields(p)
        .filter((f) => !chosen.has(f.kind))
        .map((f) => f.get());
    assert.deepEqual(values(after), values(before), note);
    const tags = (p: Project) =>
      fields(p).map((f) => f.html && f.get().match(/<[^>]*>/g));
    assert.deepEqual(tags(after), tags(before), note);
    if (!shown) assert.deepEqual(after, before, note);
    assert.ok(stored.safeParse(after).success, note);

    // Nothing is left, unless it was left on purpose.
    if (selection === everything && replacement === "Eve")
      assert.equal(
        finish(searching(corpus(after), query, options, { kinds: chosen }))
          .total,
        plan.refused,
        note,
      );

    // Undo, also after another edit elsewhere.
    updateCast(after);
    const later = structuredClone(after);
    later.title = "Renamed later";
    if (after.title === before.title) {
      const undone = reconcile(after, before, later);
      assert.deepEqual(undone, { ...before, title: later.title }, note);
    }
  }
  assert.ok(replaced > 5000 && refused > 20 && partial > 100);
});

test("plain text ends up as a simple replacement would leave it", () => {
  for (let seed = 1; seed <= 60; seed++) {
    const p = sample(random(seed));
    const before = fields(p).map((f) => [f.html, f.unique, f.get()] as const);
    carryOut(p, finish(planning(p, "Anna", { matchCase: true }, "Eve")));
    fields(p).forEach((f, i) => {
      const [rich, unique, old] = before[i];
      if (!rich && !unique)
        assert.equal(f.get(), old.replaceAll("Anna", "Eve"));
    });
  }
});

const book = (body: string, more: object = {}) => {
  const p = sample(random(7));
  delete p.game;
  delete p.trash;
  p.acts.length = 1;
  p.acts[0].chapters.length = 1;
  const [scene] = (p.acts[0].chapters[0].scenes = [
    p.acts[0].chapters[0].scenes[0],
  ]);
  Object.assign(scene, { body, html: true, comments: [], ...more });
  return { p, scene };
};
const scenes = { filter: (f: { kind: Kind }) => f.kind === "Scenes" };

test("comments stay with their passage when its words change", () => {
  const comment = (quote: string, from: number) => ({
    id: quote + from,
    quote,
    from,
    body: "Anna?",
    author: "Anna",
    resolved: false,
  });
  // Positions as the editor counts them: 1 is the start of the first paragraph.
  const { p, scene } = book(
    "<p>Anna met Anna.</p><ul><li><p>Then <em>An</em>na left the pier.</p></li></ul>",
    {
      summary: "",
      title: "",
      comments: [
        comment("Anna", 10),
        comment("Anna left", 24),
        comment("the pier", 34),
        comment("gone", 3),
        comment("", 4),
      ],
    },
  );
  const plan = finish(
    planning(p, "Anna", { matchCase: true }, "Eleonora", scenes),
  );
  assert.equal(carryOut(p, plan).count, 3);
  assert.equal(
    scene.body,
    "<p>Eleonora met Eleonora.</p><ul><li><p>Then <em>Eleonora</em> left the pier.</p></li></ul>",
  );
  assert.deepEqual(
    scene.comments!.map((n) => [n.quote, n.from]),
    [
      ["Eleonora", 14],
      ["Eleonora left", 32],
      ["the pier", 46],
      ["gone", 3],
      ["", 4],
    ],
  );
  assert.ok(scene.comments!.every((n) => n.body === "Anna?"));
});

test("a quote that starts or ends inside a match is still in the scene", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const r = random(seed);
    const text = Array.from({ length: 12 }, () => r.pick(words)).join(" ");
    const { p, scene } = book("<p>" + text + "</p>");
    const start = r.below(text.length - 8),
      quote = text.slice(start, start + 1 + r.below(12));
    scene.comments = [
      {
        id: "c",
        quote,
        from: start + 1,
        body: "",
        author: "",
        resolved: false,
      },
    ];
    carryOut(
      p,
      finish(planning(p, "Anna?", { regex: true }, "Eleonora", scenes)),
    );
    const [c] = scene.comments;
    const now = scene.body.slice(3, -4);
    assert.equal(
      now.slice(c.from - 1, c.from - 1 + c.quote.length),
      c.quote,
      "seed " + seed,
    );
  }
});

test("thousands of matches are counted and replaced, not the first 2,000", () => {
  const { p, scene } = book("<p>" + "Anna went. ".repeat(120_000) + "</p>");
  const found = search(corpus(p, scenes.filter), "Anna went", {});
  assert.equal(found.total, 120_000);
  assert.equal(found.matches.length, 2000);
  const last = "scene:" + scene.id + ":body#119999";
  const plan = finish(
    planning(p, "Anna went", {}, "Eve went", {
      ...scenes,
      selection: { all: true, except: new Set([last]) },
    }),
  );
  assert.equal(carryOut(p, plan).count, 119_999);
  assert.ok(scene.body.endsWith("Eve went. Anna went. </p>"));
});

test("a text that changed after the search is left alone and reported", () => {
  const { p, scene } = book("<p>Anna</p>", { title: "Anna", summary: "Anna" });
  const plan = finish(planning(p, "Anna", {}, "Eve", scenes));
  scene.summary = "Anna, edited";
  assert.deepEqual(carryOut(p, plan, true), { count: 2, skipped: 1 });
  assert.equal(scene.title, "Anna", "a dry run changes nothing");
  assert.deepEqual(carryOut(p, plan), { count: 2, skipped: 1 });
  assert.equal(scene.summary, "Anna, edited");
});

test("text that would not fit or would repeat a code name is refused", () => {
  const p = sample(random(3));
  p.publishing = { draft: "Anna ".repeat(20) };
  p.game = {
    lines: [],
    quests: [],
    variables: ["anna_a", "anna_b", "other"].map((key, i) => ({
      id: "v" + i,
      title: "",
      key,
      kind: "Number",
      initial: 0,
      character: "",
    })),
  };
  const run = (query: string, replacement: string, kind: Kind) => {
    const copy = structuredClone(p);
    const plan = finish(
      planning(copy, query, { regex: true }, replacement, {
        filter: (f) => f.kind === kind,
      }),
    );
    carryOut(copy, plan);
    assert.ok(stored.safeParse(copy).success);
    return { ...plan, keys: copy.game!.variables.map((v) => v.key) };
  };
  assert.equal(run("Anna", "Annabella Maria", "Title page").refused, 20);
  // Both would become "eve": the first one does.
  const same = run("anna_.", "eve", "Game code");
  assert.deepEqual(same.keys, ["eve", "anna_b", "other"]);
  assert.equal(same.refused, 1);
  assert.equal(run("anna", "Eve Smith", "Game code").refused, 2);
  assert.deepEqual(run("anna", "eve", "Game code").keys, [
    "eve_a",
    "eve_b",
    "other",
  ]);
  // $` repeats all the text before each match.
  const long = "Anna ".repeat(40_000);
  p.snippets = [{ id: "s", title: "", body: long, pinned: false, date: "" }];
  assert.equal(run("Anna", "$`$`", "Snippets").refused, 40_000);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { mediaIds } from "../server/media.ts";
import { decide } from "../shared/conflicts.ts";
import { describe } from "../shared/questions.ts";
import { merge3 } from "../shared/merge.ts";
import {
  newAct,
  newChapter,
  newScene,
  outline,
  type Project,
} from "../shared/model.ts";
import {
  balanced,
  blocksOf,
  mergeText,
  sentenceEnds,
} from "../shared/passages.ts";
import { same } from "../shared/patch.ts";
import { schema } from "../shared/schema.ts";
import { htmlText } from "../shared/text.ts";
import { discard } from "../shared/trash.ts";
import {
  marker,
  random,
  randomEdit,
  sampleBook,
  sentence,
  type Random,
} from "./random.ts";

const paragraphs = (...list: string[]) =>
  list.map((x) => "<p>" + x + "</p>").join("");
const by = { author: "me", date: "2026-01-01T00:00:00.000Z" };

test("two versions of one sentence are never mixed", () => {
  for (const [base, mine, theirs, html] of [
    ["100 coins", "200 coins", "150 coins", false],
    ["night", "knight", "nightmare", false],
    ["<p>He had 100 coins.</p>", "<p>He had 200.</p>", "<p>150.</p>", true],
    // Both change the formatting of one paragraph.
    [
      "<p>One word. Two words.</p>",
      "<p><em>One</em> word. Two words.</p>",
      "<p>One word. <strong>Two</strong> words.</p>",
      true,
    ],
    // Tags that don't pair up can't be cut safely.
    ["<p>One", "<p>Two", "<p>Three", true],
  ] as const) {
    const { text, passages } = mergeText(base, mine, theirs, html);
    assert.equal(text, theirs);
    assert.deepEqual(passages, [{ after: "", base, mine, theirs }]);
  }
});

test("changes to different sentences and paragraphs fit together", () => {
  const cases: [string, string, string, string][] = [
    [
      paragraphs("Alpha left. Zulu stayed."),
      paragraphs("Beta left. Zulu stayed."),
      paragraphs("Alpha left. Tango stayed."),
      paragraphs("Beta left. Tango stayed."),
    ],
    // One splits the paragraph, the other corrects its second half.
    [
      paragraphs("Alpha left. Zulu stayd."),
      paragraphs("Alpha left.", "Zulu stayd."),
      paragraphs("Alpha left. Zulu stayed."),
      paragraphs("Alpha left.", "Zulu stayed."),
    ],
    [
      paragraphs("Alpha left.", "Zulu stayd."),
      paragraphs("Alpha left. Zulu stayd."),
      paragraphs("Alpha left.", "Zulu stayed."),
      paragraphs("Alpha left. Zulu stayed."),
    ],
    [
      paragraphs("Alpha left. Zulu stayed."),
      "<h2>Alpha left. Zulu stayed.</h2>",
      paragraphs("Alpha left. Zulu went too."),
      "<h2>Alpha left. Zulu went too.</h2>",
    ],
    // New paragraphs at the same place are both kept.
    [
      paragraphs("Alpha left."),
      paragraphs("Alpha left.", "Rain fell on the harbour."),
      paragraphs("Alpha left.", "Nobody spoke for hours."),
      paragraphs(
        "Alpha left.",
        "Nobody spoke for hours.",
        "Rain fell on the harbour.",
      ),
    ],
    // The same new paragraph on both sides goes in once.
    [
      paragraphs("Alpha left."),
      paragraphs("Alpha left.", "Rain fell.", "It was cold."),
      paragraphs("Alpha left.", "Rain fell."),
      paragraphs("Alpha left.", "Rain fell.", "It was cold."),
    ],
    [
      "<ul><li><p>Red.</p></li><li><p>Blue.</p></li></ul>",
      "<ul><li><p>Red.</p></li><li><p>Blue.</p></li><li><p>Green.</p></li></ul>",
      "<ul><li><p>Dark red.</p></li><li><p>Blue.</p></li></ul>",
      "<ul><li><p>Dark red.</p></li><li><p>Blue.</p></li><li><p>Green.</p></li></ul>",
    ],
    [
      paragraphs("一つ。二つ。三つ。"),
      paragraphs("一つ。二つ目。三つ。"),
      paragraphs("一つ。二つ。三つ目。"),
      paragraphs("一つ。二つ目。三つ目。"),
    ],
  ];
  for (const [base, mine, theirs, both] of cases)
    assert.deepEqual(mergeText(base, mine, theirs, true), {
      text: both,
      passages: [],
    });
  assert.equal(
    mergeText("One\nTwo", "One\nTwo\nThree", "One\nTwo more").text,
    "One\nTwo more\nThree",
  );
});

test("a paragraph that was continued isn't taken for the new one before it", () => {
  const p = (...all: string[]) => all.map((x) => `<p>${x}</p>`).join("");
  const mine = "Anna left. She took the last train to the coast.";
  const { text, passages } = mergeText(
    p("Rain fell.", "Anna left."),
    p("Rain fell.", "Bo left.", mine),
    p("Rain fell.", "Anna left. It rained."),
    true,
  );
  assert.equal(text, p("Rain fell.", "Bo left.", "Anna left. It rained."));
  assert.deepEqual(
    passages.map((x) => [x.mine, x.theirs]),
    [[p(mine), p("Anna left. It rained.")]],
  );
});

test("abbreviations, quotes and other scripts don't cut a sentence", () => {
  const cut = (text: string) => {
    let at = 0;
    return [...sentenceEnds(text), text.length].map((e) =>
      text.slice(at, (at = e)).trim(),
    );
  };
  assert.deepEqual(cut("Mr. Hale left. He was late."), [
    "Mr. Hale left.",
    "He was late.",
  ]);
  assert.deepEqual(cut("“Stop!” she said. “Why?” It rained."), [
    "“Stop!” she said.",
    "“Why?”",
    "It rained.",
  ]);
  assert.deepEqual(cut("Πού πας; Εδώ μένω. 3.5 ευρώ; Ναι"), [
    "Πού πας;",
    "Εδώ μένω.",
    "3.5 ευρώ;",
    "Ναι",
  ]);
});

test("a long scene merges quickly and hostile text can't hang the merge", () => {
  const scene = (word: string, every = 1) =>
    Array.from({ length: 5000 }, (_, i) =>
      paragraphs(
        `Paragraph ${i} starts here and ${i % every ? "it" : word} goes on. ` +
          `The second sentence of ${i} follows. And a third one.`,
      ),
    ).join("");
  // Processor time, because other work on the PC doesn't count.
  const time = (run: () => unknown) => {
    const start = process.cpuUsage();
    run();
    const { user, system } = process.cpuUsage(start);
    return (user + system) / 1000;
  };
  // Mine changes every paragraph and adds one, theirs every seventh.
  // Usually below three seconds. Work that grows with the square of the
  // length takes more than half a minute.
  const slow = 10_000;
  assert.ok(
    time(() => {
      const { text, passages } = mergeText(
        scene("it"),
        scene("she") + "<p>The end.</p>",
        scene("it").replaceAll("5 follows", "5 ends"),
        true,
      );
      assert.equal(passages.length, 0);
      assert.ok(text.includes("she goes on. The second sentence of 5 ends."));
    }) < slow,
  );
  for (const text of [
    "<".repeat(600_000),
    "<p></p>".repeat(90_000),
    "<p>" + ". ".repeat(300_000) + "</p>",
    '<p a="'.repeat(90_000),
    "<p>" + "Aa. B ".repeat(100_000) + "</p>",
    "<b>".repeat(90_000) + "x" + "</b>".repeat(90_000),
    Array.from({ length: 30_000 }, (_, i) => `<p>${(i * 7) % 311}</p>`).join(
      "",
    ),
  ]) {
    const middle = text.length >> 1;
    const other = text.slice(0, middle) + "<p>x</p>" + text.slice(middle);
    const taken = time(() => {
      mergeText(text, other, "<p>y</p>" + text, true);
      mergeText(text, [...text].reverse().join(""), other, true);
      mergeText(text, other, text + "z");
    });
    assert.ok(taken < slow, text.slice(0, 12) + " took " + Math.round(taken));
  }
});

/** Changes prose the way people do: words, sentences, paragraphs, formats. */
function rewrite(html: string, r: Random): string {
  const list = blocksOf(html, true)!;
  const at = r.below(Math.max(1, list.length));
  const inner = (list[at] ?? "<p></p>").replace(/^<\w+>|<\/\w+>$/g, "");
  const parts = inner.split(/(?<=\.) /);
  const n = r.below(parts.length);
  const wrap = (x: string) => "<p>" + x + "</p>";
  r.pick([
    () => {
      parts[n] = parts[n].replace(/(?<!<\/?)\b\w+(?=\W*(<|$))/, marker());
      list[at] = wrap(parts.join(" "));
    },
    () => {
      parts.splice(n, 0, "A" + marker() + " " + sentence(r));
      list[at] = wrap(parts.join(" "));
    },
    () => {
      parts.splice(n, 1);
      list[at] = wrap(parts.join(" "));
    },
    () => list.splice(at, 0, wrap("A" + marker() + " " + sentence(r))),
    () => list.push(wrap("A" + marker() + " " + sentence(r))),
    () => list.splice(at, 1),
    () => {
      if (parts.length > 1)
        list[at] =
          wrap(parts.slice(0, n).join(" ")) + wrap(parts.slice(n).join(" "));
    },
    () => {
      if (list[at + 1])
        list.splice(
          at,
          2,
          list[at].replace(/<\/p>$/, " ") + list[at + 1].replace(/^<p>/, ""),
        );
    },
    () => {
      if (!parts[n].includes("<")) parts[n] = "<em>" + parts[n] + "</em>";
      list[at] = wrap(parts.join(" "));
    },
  ])();
  return list.join("");
}
function edited(base: Project, r: Random, count: number) {
  const p = structuredClone(base);
  for (let i = 0; i < count; i++) {
    if (r.chance(0.5)) {
      const { scene } = r.pick(outline(p));
      scene.body = rewrite(scene.body, r);
    } else if (r.chance(0.1)) {
      const rows = outline(p);
      if (rows.length > 3) discard(p, r.pick(rows).scene.id);
      for (const a of p.acts) {
        for (const c of a.chapters)
          if (!c.scenes.length) c.scenes.push(newScene());
      }
    } else randomEdit(p, r);
  }
  return p;
}
const sentences = (html: string) =>
  htmlText(html)
    .split("\n")
    .flatMap((line) => {
      let at = 0;
      return [...sentenceEnds(line), line.length].map((e) =>
        line.slice(at, (at = e)).trim(),
      );
    });
const marks = (value: unknown) =>
  new Set(JSON.stringify(value).match(/w[0-9a-z]+q/g) ?? []);

test("random edits from two writers end up in the project or in a question", () => {
  let questions = 0,
    clean = 0;
  for (let seed = 1; seed <= 700; seed++) {
    const r = random(seed),
      say = (what: string) => "seed " + seed + ": " + what;
    const base = sampleBook(r);
    const mine = edited(base, r, 1 + r.below(6)),
      theirs = edited(base, r, 1 + r.below(6));
    const before = [base, mine, theirs].map((p) => JSON.stringify(p));
    const { project, conflicts } = merge3(base, mine, theirs, by);
    assert.deepEqual(
      [base, mine, theirs].map((p) => JSON.stringify(p)),
      before,
      say("the versions stay as they are"),
    );
    if (conflicts.length) questions++;
    else clean++;
    const check = schema.safeParse(project);
    assert.ok(check.success, say("valid " + check.error));
    assert.ok(same(check.data, project), say("nothing the schema drops"));

    // New words of either side are there, and none that both removed.
    const now = marks(project);
    const known = marks(base);
    for (const side of [mine, theirs])
      for (const word of marks(side))
        if (!known.has(word)) assert.ok(now.has(word), say("lost " + word));

    // Scenes and entries only go when someone deleted them.
    const ids = (p: Project) =>
      new Set([
        ...outline(p).flatMap((x) => [x.act.id, x.chapter.id, x.scene.id]),
        ...p.entries.map((e) => e.id),
        ...(p.game?.lines ?? []).map((l) => l.id),
      ]);
    const [old, a, b, all] = [base, mine, theirs, project].map(ids);
    for (const x of new Set([...a, ...b]))
      if (!all.has(x))
        assert.ok(old.has(x) && !(a.has(x) && b.has(x)), say("lost item " + x));

    // Every sentence was written by someone, and tags pair up.
    const scenesOf = (p: Project) =>
      new Map(outline(p).map((x) => [x.scene.id, x.scene.body]));
    const versions = [base, mine, theirs].map(scenesOf);
    for (const { scene } of outline(project)) {
      assert.ok(balanced(scene.body), say(scene.body));
      const written = new Set(
        versions.flatMap((v) => sentences(v.get(scene.id) ?? "")),
      );
      for (const x of sentences(scene.body))
        assert.ok(!x || written.has(x), say("nobody wrote: " + x));
    }

    // Any answer to every question leaves a valid project without questions.
    const settled = structuredClone(project);
    for (const c of conflicts) {
      const q = describe(settled, c);
      assert.ok(q.item, say("a name for " + c.path.join("/")));
      const choice = r.pick(["mine", "theirs", "both"] as const);
      assert.equal(decide(settled, c.id, choice), undefined, say(choice));
    }
    assert.equal(settled.conflicts, undefined);
    const final = schema.safeParse(settled);
    assert.ok(final.success, say("settled " + final.error));
    for (const { scene } of outline(settled))
      assert.ok(balanced(scene.body), say("settled " + scene.body));
  }
  // Both kinds of result were really tried.
  assert.ok(questions > 100 && clean > 100, questions + " and " + clean);
});

test("edits to different sentences give the base with both edits", () => {
  // Enough different words to tell one paragraph from another.
  const prose = (r: Random) =>
    Array.from({ length: 4 + r.below(8) }, () => "v" + r.below(400)).join(" ") +
    ".";
  for (let seed = 1; seed <= 400; seed++) {
    const r = random(seed);
    const text = Array.from({ length: 1 + r.below(5) }, () =>
      Array.from({ length: 1 + r.below(5) }, () => "A" + prose(r)),
    );
    const html = (list: string[][]) =>
      paragraphs(...list.map((x) => x.join(" ")));
    const mine = structuredClone(text),
      theirs = structuredClone(text),
      both = structuredClone(text);
    for (const [i, p] of text.entries())
      for (const n of p.keys()) {
        const who = r.below(4);
        if (who > 1) continue;
        const next = "A" + marker() + ".";
        (who ? mine : theirs)[i][n] = both[i][n] = next;
      }
    assert.deepEqual(
      mergeText(html(text), html(mine), html(theirs), true),
      { text: html(both), passages: [] },
      "seed " + seed,
    );
  }
});

test("moving, deleting and writing at the same time keeps every scene", () => {
  const r = random(5),
    base = sampleBook(r);
  const [one, two] = base.acts[0].chapters;
  const scene = one.scenes[0].id;
  const at = (p: Project, key: string) =>
    outline(p).find((x) => x.scene.id === key);

  // Moved on one side, rewritten on the other.
  const mine = structuredClone(base),
    theirs = structuredClone(base);
  mine.acts[0].chapters[1].scenes.push(
    ...mine.acts[0].chapters[0].scenes.splice(0, 1),
  );
  at(theirs, scene)!.scene.body = "<p>New text.</p>";
  let merged = merge3(base, mine, theirs, by);
  assert.deepEqual(merged.conflicts, []);
  assert.equal(at(merged.project, scene)!.chapter.id, two.id);
  assert.equal(at(merged.project, scene)!.scene.body, "<p>New text.</p>");
  assert.equal(outline(merged.project).length, outline(base).length);

  // The chapter it was moved to is deleted on the other side.
  const gone = structuredClone(base);
  discard(gone, two.id);
  merged = merge3(base, mine, gone, by);
  assert.equal(at(merged.project, scene)!.chapter.id, two.id);
  assert.equal(merged.conflicts[0].kind, "deleted");

  // Deleted on my side, rewritten on theirs: it stays, and I am asked.
  const removed = structuredClone(base);
  discard(removed, scene);
  merged = merge3(base, removed, theirs, by);
  assert.equal(at(merged.project, scene)!.scene.body, "<p>New text.</p>");
  const [question] = merged.conflicts;
  assert.equal(describe(merged.project, question).deletedBy, "mine");
  const kept = structuredClone(merged.project);
  decide(kept, question.id, "theirs");
  assert.ok(at(kept, scene));
  decide(merged.project, question.id, "mine");
  assert.ok(!at(merged.project, scene));
  assert.ok(merged.project.trash!.some((x) => x.item.id === scene));

  // Both empty a chapter together.
  const [a, b] = [structuredClone(base), structuredClone(base)];
  a.acts[0].chapters[0].scenes.splice(0, 2);
  b.acts[0].chapters[0].scenes.splice(2, 1);
  merged = merge3(base, a, b, by);
  assert.equal(merged.project.acts[0].chapters[0].scenes.length, 1);
  assert.ok(schema.safeParse(merged.project).success);
});

test("a deleted scene that moved into something new is asked about", () => {
  const base = sampleBook(random(5));
  const [act] = base.acts,
    [chapter] = act.chapters,
    [scene] = chapter.scenes;
  const chapters = (p: Project) => p.acts.flatMap((a) => a.chapters);
  const without = (key: string) => {
    const p = structuredClone(base);
    discard(p, key);
    return p;
  };
  // The new parent comes with the moved item, on either side.
  const sceneMoved = structuredClone(base);
  sceneMoved.acts[0].chapters.push({
    ...newChapter(),
    scenes: sceneMoved.acts[0].chapters[0].scenes.splice(0, 1),
  });
  const chapterMoved = structuredClone(base);
  chapterMoved.acts.push({
    ...newAct(),
    chapters: chapterMoved.acts[0].chapters.splice(0, 1),
  });
  for (const [moved, key] of [
    [sceneMoved, scene.id],
    [chapterMoved, chapter.id],
  ] as const) {
    const deleted = without(key);
    for (const [mine, theirs, deletedBy] of [
      [moved, deleted, "theirs"],
      [deleted, moved, "mine"],
    ] as const) {
      const { project, conflicts } = merge3(base, mine, theirs, by);
      const ids = [
        ...chapters(project).map((c) => c.id),
        ...outline(project).map((r) => r.scene.id),
      ];
      assert.equal(ids.filter((x) => x === key).length, 1);
      // One question, also when a chapter takes its scenes along.
      assert.deepEqual(
        conflicts.map((c) => [c.kind, c.path.at(-1)]),
        [["deleted", "#" + key]],
      );
      assert.equal(describe(project, conflicts[0]).deletedBy, deletedBy);
      assert.ok(schema.safeParse(project).success);
      const decided = structuredClone(project);
      decide(decided, conflicts[0].id, deletedBy);
      assert.ok(!JSON.stringify(decided.acts).includes(key));
    }
  }

  // Scenes that come back with their own chapter are one question together.
  const edited = structuredClone(base);
  edited.acts[0].chapters[0].scenes[0].body = "<p>New text.</p>";
  edited.acts[0].chapters[0].scenes.push(newScene());
  const { conflicts } = merge3(base, edited, without(chapter.id), by);
  assert.deepEqual(
    conflicts.map((c) => c.path.at(-1)),
    ["#" + chapter.id],
  );
});

test("answers put the chosen text back in its place", () => {
  const base = sampleBook(random(3));
  const row = outline(base)[0].scene;
  row.body = paragraphs("First here.", "Old middle.", "Last here.");
  const version = (text: string) => {
    const p = structuredClone(base);
    outline(p)[0].scene.body = paragraphs("First here.", text, "Last here.");
    return p;
  };
  const { project, conflicts } = merge3(
    base,
    version("My <em>middle</em>."),
    version("Their middle."),
    by,
  );
  const [{ id }] = conflicts;
  const q = describe(project, conflicts[0]);
  assert.deepEqual(
    [q.base, q.mine, q.theirs, q.moved, q.author],
    ["Old middle.", "My middle.", "Their middle.", false, "me"],
  );
  const after = (choice: Parameters<typeof decide>[2], from = project) => {
    const p = structuredClone(from);
    assert.equal(decide(p, id, choice), undefined);
    assert.equal(p.conflicts, undefined);
    return outline(p)[0].scene.body;
  };
  const middle = (...text: string[]) =>
    paragraphs("First here.", ...text, "Last here.");
  assert.equal(after("theirs"), middle("Their middle."));
  assert.equal(after("mine"), middle("My <em>middle</em>."));
  assert.equal(after("both"), middle("Their middle.", "My <em>middle</em>."));
  assert.equal(after({ text: "A < B.\nNew." }), middle("A &lt; B.", "New."));
  // Someone kept writing in the passage: mine is added, nothing is replaced.
  const later = structuredClone(project);
  outline(later)[0].scene.body = middle("Their middle, longer.");
  assert.equal(describe(later, conflicts[0]).moved, true);
  assert.equal(
    after("mine", later),
    middle("My <em>middle</em>.", "Their middle, longer."),
  );
  // A scene that is gone takes its question with it.
  const without = structuredClone(project);
  discard(without, row.id);
  assert.equal(decide(without, id, "mine"), undefined);
  assert.equal(without.conflicts, undefined);
});

test("an answer never replaces words written since the question", () => {
  const base = sampleBook(random(7)),
    since = " Written since.";
  const row = (p: Project) => outline(p)[0].scene;
  Object.assign(row(base), { body: "Old.", html: false, title: "Old" });
  const version = (change: (p: Project) => unknown) => {
    const p = structuredClone(base);
    change(p);
    return p;
  };
  /** The project after "Use this instead", and what the panel said before. */
  const answer = (
    mine: (p: Project) => unknown,
    theirs: (p: Project) => unknown,
    later: (p: Project) => unknown,
  ) => {
    const merged = merge3(base, version(mine), version(theirs), by);
    const p = structuredClone(merged.project);
    const [question] = p.conflicts!;
    assert.equal(p.conflicts!.length, 1);
    assert.equal(describe(p, question).moved, false);
    later(p);
    const q = describe(p, question);
    assert.equal(decide(p, question.id, "mine"), undefined);
    schema.parse(p);
    return { p, q };
  };
  const text = (body: string, html: boolean) => (p: Project) =>
    Object.assign(row(p), { body, html });

  // The first edit of an old scene turns all of it into HTML.
  for (const html of [true, false]) {
    const theirs = html ? "<p>Theirs.</p>" : "Theirs.";
    const { p, q } = answer(
      text("<p>Mine.</p>", true),
      text(theirs, html),
      (p) => (row(p).body = theirs.replace("Theirs.", "$&" + since)),
    );
    assert.deepEqual([q.theirs, q.adds], ["Theirs." + since, true]);
    assert.equal(row(p).body, `<p>Theirs.${since}</p><p>Mine.</p>`);
    assert.equal(row(p).html, true);
  }
  // The same text by hand needs no copy of it.
  const both = answer(
    text("<p>Mine.</p>", true),
    text("<p>Theirs.</p>", true),
    text("<p>Mine.</p>", true),
  );
  assert.equal(row(both.p).body, "<p>Mine.</p>");

  const title = (words: string) => (p: Project) => (row(p).title = words);
  const titled = answer(title("Mine"), title("Theirs"), title("Newer"));
  assert.deepEqual([titled.q.theirs, titled.q.adds], ["Newer", true]);
  assert.equal(row(titled.p).title, "Newer / Mine");

  // A choice can't be added. The panel says what it replaces.
  const status = (words: string) => (p: Project) => (row(p).status = words);
  const chosen = answer(status("Draft"), status("Done"), status("Edited"));
  assert.deepEqual(
    [chosen.q.theirs, chosen.q.moved, chosen.q.adds, chosen.q.both],
    ["Edited", true, false, false],
  );
  assert.equal(row(chosen.p).status, "Draft");
  const language = (x: string) => (p: Project) => (p.language = x);
  const spoken = answer(language("en"), language("de"), () => {});
  assert.deepEqual([spoken.q.both, spoken.p.language], [false, "en"]);
});

test("an answer finds its own passage among equal ones", () => {
  const base = sampleBook(random(8));
  const row = (p: Project) => outline(p)[0].scene;
  const version = (...list: string[]) => {
    const p = structuredClone(base);
    Object.assign(row(p), { body: paragraphs(...list), html: true });
    return p;
  };
  const { project } = merge3(
    version("One.", "Maybe.", "Two.", "Yes."),
    version("One.", "No.", "Two.", "Yes."),
    version("One.", "Yes.", "Two.", "Yes."),
    by,
  );
  const [question] = project.conflicts!;
  row(project).body = paragraphs("One.", "Yes, he said.", "Two.", "Yes.");
  assert.equal(describe(project, question).theirs, "Yes, he said.");
  decide(project, question.id, "mine");
  assert.equal(
    row(project).body,
    paragraphs("One.", "No.", "Yes, he said.", "Two.", "Yes."),
  );
});

test("an answer from one writer reaches the other", () => {
  const base = sampleBook(random(4));
  const titled = (title: string) => ({ ...structuredClone(base), title });
  const first = merge3(base, titled("Mine"), titled("Theirs"), by).project;
  assert.equal(first.title, "Theirs");
  assert.equal(first.conflicts!.length, 1);
  // The same edits merged again, as a second tab would, are one question.
  const again = merge3(base, titled("Mine"), titled("Theirs")).project;
  assert.equal(merge3(base, first, again, by).project.conflicts!.length, 1);
  const settled = structuredClone(first);
  decide(settled, first.conflicts![0].id, "mine");
  const writing = structuredClone(first);
  outline(writing)[0].scene.summary = "Later";
  const { project } = merge3(first, writing, settled, by);
  assert.equal(project.title, "Mine");
  assert.equal(project.conflicts, undefined);
  assert.equal(outline(project)[0].scene.summary, "Later");
});

test("two valid versions never make a project the server refuses", () => {
  const base = sampleBook(random(6));
  const [a, b] = outline(base).map((x) => x.scene.id);
  const depend = (from: string, on: string) => {
    const p = structuredClone(base);
    outline(p).find((x) => x.scene.id === from)!.scene.dependsOn = [on];
    return p;
  };
  const circle = merge3(base, depend(a, b), depend(b, a), by);
  assert.ok(schema.safeParse(circle.project).success);
  assert.equal(circle.conflicts.length, 1);
  const waiting = structuredClone(circle.project);
  assert.match(decide(waiting, circle.conflicts[0].id, "mine")!, /each other/);
  assert.ok(schema.safeParse(waiting).success);
  assert.equal(waiting.conflicts!.length, 1);

  const named = (key: string) => {
    const p = structuredClone(base);
    p.game!.variables.push({
      id: crypto.randomUUID(),
      title: "Trust",
      key,
      kind: "Number",
      initial: 0,
      character: "",
    });
    p.relationshipHistory = [{ id: crypto.randomUUID(), scene: a, links: [] }];
    return p;
  };
  const game = merge3(base, named("trust"), named("trust"), by).project;
  assert.ok(schema.safeParse(game).success);
  assert.deepEqual(game.game!.variables.map((v) => v.key).sort(), [
    "trust",
    "trust_2",
  ]);
  // The whole game removed on one side, one line changed on the other.
  const without = structuredClone(base);
  delete without.game;
  const line = structuredClone(base);
  line.game!.lines[0].text = "Changed";
  for (const [x, y] of [
    [without, line],
    [line, without],
  ]) {
    const { project, conflicts } = merge3(base, x, y, by);
    assert.equal(project.game!.lines[0].text, "Changed");
    assert.deepEqual(
      conflicts.map((c) => [c.kind, c.path]),
      [["deleted", ["game"]]],
    );
    decide(project, conflicts[0].id, x === without ? "mine" : "theirs");
    assert.equal(project.game, undefined);
  }
});

test("a picture that only a question holds still belongs to the project", () => {
  const base = sampleBook(random(6));
  const version = (portrait: string) => {
    const p = structuredClone(base);
    p.entries[0].portrait = "media:" + portrait;
    return p;
  };
  const { project, conflicts } = merge3(
    base,
    version("mine-0001"),
    version("theirs-0001"),
    by,
  );
  assert.equal(conflicts.length, 1);
  const ids = mediaIds(project);
  assert.ok(ids.has("mine-0001") && ids.has("theirs-0001"));
});

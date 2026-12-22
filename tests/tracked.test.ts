import test from "node:test";
import assert from "node:assert/strict";
import { blocksOf } from "../src/blocks.ts";
import { assemble, compareVersions, type Comparison } from "../src/tracked.ts";
import { htmlText } from "../shared/text.ts";

const compare = (a: string, b: string, html = true) =>
  compareVersions(a, b, { html, limit: 20_000 });
const labels = (c: Comparison) => c.changes.map((x) => x.label);
const only = (c: Comparison, n: number) =>
  assemble(c.nodes, (i) => i === n, false);

test("blocks keep every character of the original", () => {
  for (const html of [
    "",
    "plain",
    "  <p>a</p>\n\n<p>b</p>  ",
    "<p>a</p>loose <strong>text</strong> here<hr><p>b",
    "</p><p>a</p></div>",
    '<p title="a > b">x</p><!-- <p>no</p> --><ul><li><p>1</p></li></ul>',
    "<<p>a</p>" + "<".repeat(5000),
    '<p a="' + "<p>".repeat(5000),
  ])
    assert.equal(
      blocksOf(html)
        .map((b) => b.raw)
        .join(""),
      html,
    );
  assert.deepEqual(
    blocksOf("<h2>A</h2>\n<p>b</p><hr>").map((b) => [b.name, b.inner]),
    [
      ["h2", "A"],
      ["p", "b"],
      ["hr", ""],
    ],
  );
});

test("paragraph splits and joins are changes and keep their paragraphs", () => {
  const one = "<p>She left. He stayed.</p><p>Rain fell.</p>",
    two = "<p>She left.</p><p>He stayed.</p><p>Rain fell.</p>";
  const split = compare(one, two);
  assert.deepEqual(labels(split), ["Paragraph split"]);
  assert.equal(only(split, 0), two);
  const joined = compare(two, one);
  assert.deepEqual(labels(joined), ["Paragraphs joined"]);
  assert.equal(only(joined, 0), one);
});

test("rejecting one edit in a paragraph leaves the other paragraphs apart", () => {
  const a = "<p>One cold morning.</p><p>Two birds sang.</p><p>Three.</p>",
    b = "<p>One warm morning.</p><p>Two birds sang loudly.</p><p>Three.</p>";
  const c = compare(a, b);
  assert.deepEqual(labels(c), ["Text changed", "Text added"]);
  assert.equal(
    assemble(c.nodes, (i) => i !== 0, true),
    "<p>One cold morning.</p><p>Two birds sang loudly.</p><p>Three.</p>",
  );
});

test("formatting, headings and alignment are listed", () => {
  const cases: [string, string, string][] = [
    [
      "<p>a brave mouse</p>",
      "<p>a <strong>brave</strong> mouse</p>",
      "Bold added",
    ],
    [
      "<p>a <em>brave</em> mouse</p>",
      "<p>a <strong>brave</strong> mouse</p>",
      "Bold added; italics removed",
    ],
    ["<p>Part one</p>", "<h2>Part one</h2>", "Paragraph → heading 2"],
    [
      "<p>The end</p>",
      '<p style="text-align: center">The end</p>',
      "Paragraph → paragraph, centered",
    ],
    ["<p>a</p>", "<p>a</p><hr>", "Divider added"],
    ["<p>a</p><p>new</p>", "<p>a</p>", "Paragraph removed"],
    ["<p>a</p>", "<p>a</p><p></p>", "Empty paragraph added"],
    ["<p>a b</p>", "<p>a<br>b</p>", "Line break added"],
  ];
  for (const [a, b, label] of cases) {
    const c = compare(a, b);
    assert.deepEqual(labels(c), [label], a + " to " + b);
    assert.equal(only(c, 0), b);
  }
});

test("each new paragraph can be taken on its own", () => {
  const c = compare("<p>a</p><p>z</p>", "<p>a</p><p>b</p><p>c</p><p>z</p>");
  assert.deepEqual(labels(c), ["Paragraph added", "Paragraph added"]);
  assert.equal(only(c, 1), "<p>a</p><p>c</p><p>z</p>");
});

test("edits inside lists, quotes and tables stay inside them", () => {
  const list = (...items: string[]) =>
    "<ul>" + items.map((x) => `<li><p>${x}</p></li>`).join("") + "</ul>";
  const a =
      list("red apples", "green pears") + "<blockquote><p>Old</p></blockquote>",
    b =
      list("red apples", "blue plums arrive", "green pears, ripe") +
      "<blockquote><p>Old</p><p>News</p></blockquote>";
  const c = compare(a, b);
  assert.equal(c.changes.length, 3);
  assert.equal(
    assemble(c.nodes, (i) => i === 0, false),
    list("red apples", "blue plums arrive", "green pears") +
      "<blockquote><p>Old</p></blockquote>",
  );
});

test("plain text scenes compare by word and line", () => {
  const a = "One two three.\nFour five.\n",
    b = "One 2 three.\nFour five.\nSix.\n";
  const c = compare(a, b, false);
  assert.equal(c.changes.length, 2);
  assert.equal(only(c, 0), "One 2 three.\nFour five.\n");
  assert.equal(only(c, 1), "One two three.\nFour five.\nSix.\n");
});

test("every change is listed, however many there are", () => {
  const a = Array.from({ length: 400 }, (_, i) => `<p>Line ${i} was red.</p>`),
    b = a.map((x) => x.replace("red", "blue"));
  const c = compare(a.join(""), b.join(""));
  assert.equal(c.changes.length, 400);
  assert.equal(only(c, 399), [...a.slice(0, 399), b[399]].join(""));
});

test("a large rewrite is compared within its time limit", () => {
  const words = (seed: number) =>
    Array.from(
      { length: 300 },
      (_, i) =>
        `<p>${Array.from({ length: 60 }, (_, k) => "w" + ((i * k * seed + k) % 977)).join(" ")}</p>`,
    ).join("");
  const a = words(3),
    b = words(7);
  const start = Date.now();
  const c = compareVersions(a, b, { limit: 300 });
  assert.ok(Date.now() - start < 10_000);
  assert.equal(
    assemble(c.nodes, () => true, true),
    b,
  );
  assert.equal(
    assemble(c.nodes, () => false, false),
    a,
  );
});

// Random documents and edits. The seed is in every message, so a failure can
// be repeated.
type Run = { text: string; marks: string[] };
type Piece =
  | { type: "text"; tag: string; runs: Run[] }
  | { type: "hold"; tag: string; items: Piece[] }
  | { type: "hr" };
function random(seed: number) {
  let s = seed + 1;
  const next = () => {
    s = (s * 48271) % 2147483647;
    return s / 2147483647;
  };
  return {
    int: (n: number) => Math.floor(next() * n),
    pick: <T>(list: readonly T[]) => list[Math.floor(next() * list.length)],
    chance: (p: number) => next() < p,
  };
}
type Random = ReturnType<typeof random>;
const vocabulary =
  "the a rain Mara said &amp; night fell, “no” cold. river's &lt;b&gt; 東京 η νύχτα and&nbsp;then слова !".split(
    " ",
  );
const markTags = [
  "strong",
  "em",
  'span data-codex="m1" class="codex"',
  'mark data-color="red"',
];
const textTags = ["p", "h2", 'p style="text-align: center"', "p", "p"];
const run = (r: Random): Run => ({
  text: Array.from({ length: 1 + r.int(5) }, () => r.pick(vocabulary)).join(
    " ",
  ),
  marks: r.chance(0.25) ? markTags.filter(() => r.chance(0.3)).slice(0, 2) : [],
});
const paragraph = (r: Random): Piece => ({
  type: "text",
  tag: r.pick(textTags),
  runs: Array.from({ length: r.int(4) }, () => run(r)),
});
function piece(r: Random, depth = 0): Piece {
  if (depth > 1 || r.chance(0.75)) return paragraph(r);
  if (r.chance(0.2)) return { type: "hr" };
  const list = r.chance(0.6);
  return {
    type: "hold",
    tag: list ? r.pick(["ul", "ol"]) : "blockquote",
    items: Array.from({ length: 1 + r.int(3) }, () =>
      list
        ? { type: "hold", tag: "li", items: [paragraph(r)] }
        : piece(r, depth + 1),
    ),
  };
}
const close = (tag: string) => "</" + tag.split(" ")[0] + ">";
function html(p: Piece): string {
  if (p.type === "hr") return "<hr>";
  const inner =
    p.type === "hold"
      ? p.items.map(html).join("")
      : p.runs
          .map(
            (x) =>
              x.marks.map((m) => "<" + m + ">").join("") +
              x.text +
              [...x.marks].reverse().map(close).join(""),
          )
          .join(" ");
  return "<" + p.tag + ">" + inner + close(p.tag);
}
function change(r: Random, pieces: Piece[], depth = 0): Piece[] {
  const out = structuredClone(pieces);
  const i = r.int(out.length + 1),
    at = out[i];
  if (!at || r.chance(0.15)) {
    out.splice(i, 0, piece(r, depth));
    return out;
  }
  if (r.chance(0.12)) {
    out.splice(i, 1);
    return out;
  }
  if (at.type === "hold") {
    if (r.chance(0.15)) at.tag = at.tag === "ul" ? "ol" : at.tag;
    at.items = change(r, at.items, depth + 1);
    if (!at.items.length) out.splice(i, 1);
    return out;
  }
  if (at.type === "hr") return out;
  switch (r.int(5)) {
    case 0:
      at.tag = r.pick(textTags);
      break;
    case 1: {
      const k = r.int(at.runs.length + 1);
      out.splice(
        i,
        1,
        { ...at, runs: at.runs.slice(0, k) },
        { ...at, runs: at.runs.slice(k) },
      );
      break;
    }
    case 2: {
      const next = out[i + 1];
      if (next?.type === "text") {
        at.runs.push(...next.runs);
        out.splice(i + 1, 1);
      }
      break;
    }
    case 3:
      at.runs.splice(r.int(at.runs.length + 1), r.int(2), run(r));
      break;
    default: {
      const target = r.pick(at.runs);
      if (target) target.marks = target.marks.length ? [] : [r.pick(markTags)];
    }
  }
  return out;
}
/** Every element is closed in order, and text only stands inside a block. */
function wellFormed(source: string, top = true) {
  for (const block of blocksOf(source)) {
    if (block.name === "hr") continue;
    assert.ok(block.name && block.close, "loose text: " + block.raw);
    if (/^(ul|ol|li|blockquote)$/.test(block.name))
      wellFormed(block.inner, false);
    else assert.match(block.name, /^(p|h2)$/);
  }
  return top;
}

test("taking all changes gives the new text, taking none the old one", () => {
  for (let seed = 0; seed < 1500; seed++) {
    const r = random(seed);
    let pieces = Array.from({ length: 1 + r.int(7) }, () => piece(r));
    const a = pieces.map(html).join(r.chance(0.2) ? "\n" : "");
    for (let n = r.int(8); n >= 0; n--) pieces = change(r, pieces);
    const b = pieces.map(html).join("");
    const c = compare(a, b);
    const all = c.changes.map((_, i) => i);
    const note = "seed " + seed;
    assert.equal(
      assemble(c.nodes, () => true, true),
      b,
      note,
    );
    assert.equal(
      assemble(c.nodes, () => false, false),
      a,
      note,
    );
    assert.deepEqual(
      c.nodes.flatMap((x) => x.changes),
      all,
      note,
    );
    // The reading view shows both versions in full.
    const read = (kind: string) =>
      c.segments
        .filter((x) => x.kind !== kind)
        .map((x) => x.text)
        .join("")
        .replace(/\[(divider|quote|(numbered )?list( item)?)\]|[\s¶]/g, "");
    const written = (x: string) => htmlText(x).replace(/\s/g, "");
    assert.equal(read("removed"), written(b), note);
    // Any selection leaves whole, well-formed blocks.
    const some = new Set(all.filter(() => r.chance(0.5)));
    const mixed = assemble(c.nodes, (i) => some.has(i), false);
    wellFormed(mixed);
    // Deciding one at a time arrives at the new text.
    let base = a,
      steps = 0;
    for (;;) {
      const now = compare(base, b);
      if (!now.changes.length) break;
      assert.ok(steps++ < 200, note + " does not end");
      base = assemble(
        now.nodes,
        (i) => i === r.int(now.changes.length) || i === 0,
        false,
      );
    }
    assert.equal(htmlText(base).trim(), htmlText(b).trim(), note);
    assert.equal(
      base.replaceAll("\n", ""),
      b.replaceAll("\n", ""),
      note + " markup",
    );
  }
});

test("random plain text is put back exactly", () => {
  for (let seed = 0; seed < 300; seed++) {
    const r = random(seed);
    const line = () =>
      Array.from({ length: r.int(7) }, () => r.pick(vocabulary)).join(" ");
    const lines = Array.from({ length: r.int(9) }, line);
    const a = lines.join("\n");
    for (let n = r.int(6); n >= 0; n--)
      lines.splice(r.int(lines.length + 1), r.int(3), line());
    const b = lines.join("\n");
    const c = compare(a, b, false);
    assert.equal(
      assemble(c.nodes, () => true, true),
      b,
      "seed " + seed,
    );
    assert.equal(
      assemble(c.nodes, () => false, false),
      a,
      "seed " + seed,
    );
  }
});

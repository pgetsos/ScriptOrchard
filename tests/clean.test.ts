import test from "node:test";
import assert from "node:assert/strict";
import { cleanHtml, cleanProject } from "../shared/clean.ts";
import { blank, newScene, type Project } from "../shared/model.ts";
import { copy, diff } from "../shared/patch.ts";
import { hostile, scrambled } from "./hostileHtml.ts";
import { startApp } from "./inProcess.ts";

// Written by the editor in Chromium. tests/clean.spec.ts checks the same with
// the editor itself.
const written = [
  '<h1>One</h1><h2 style="text-align: center;">Two</h2><h3>Three</h3><h4>Four</h4><h5>Five</h5><h6>Six</h6>',
  "<p>Plain <strong>bold</strong> <em>italic</em> <u>underlined</u> <s>struck</s> <code>code</code> <mark>marked</mark> H<sub>2</sub>O x<sup>2</sup></p>",
  "<p><strong><em><u><mark>All of them</mark></u></em></strong></p>",
  '<p style="text-align: left;">Left</p>',
  '<p style="text-align: center;">Centre</p>',
  '<p style="text-align: right;">Right</p>',
  '<p style="text-align: justify;">Justified</p>',
  "<p>Line<br>break, &lt;tag&gt; &amp;amp; “quotes”&nbsp;—&nbsp;ελληνικά 日本語 👩‍👩‍👧</p>",
  "<p></p>",
  '<p><a target="_blank" rel="noopener noreferrer nofollow" href="https://example.com/a?b=1&amp;c=%22d%22#e">link</a> <a target="_self" rel="author" href="http://example.com/a b" title="A &quot;title&quot; &lt;b&gt;">other</a></p>',
  '<p>Met <span data-codex="ENTRY" class="reference" data-entry="ENTRY">Mara</span>.</p>',
  "<blockquote><p>Quote</p>",
  "<blockquote><p>Inner</p>",
  "</blockquote>",
  "</blockquote>",
  "<ul><li><p>One</p>",
  "<ul><li><p>Two</p>",
  "</li></ul>",
  "</li></ul>",
  '<ol start="3" type="a"><li><p>Three</p>',
  "</li></ol>",
  "<ol><li><p>One</p>",
  "</li></ol>",
  '<pre><code class="language-ts">if (a &lt; b &amp;&amp; c) {\n  go();\n}</code></pre>',
  "<pre><code>plain</code></pre>",
  "<hr>",
  '<table style="width: 200px;"><colgroup><col style="width: 120px;"><col style="width: 80px;"></colgroup><tbody><tr><th colspan="2" colwidth="120,80"><p>Head</p>',
  '</th></tr><tr><td rowspan="2" colwidth="120" style="text-align: right;"><p>Cell</p>',
  '</td><td colwidth="80"><p style="text-align: center;">Centre</p>',
  '</td></tr><tr><td colwidth="80"><p></p>',
  "</td></tr></tbody></table>",
  "<p>End</p>",
].join("");

test("text from the editor comes back character for character", () => {
  assert.equal(cleanHtml(written), written);
  for (const same of [
    "",
    "Plain text",
    "<p>1 &lt; 2 &gt; 0</p>",
    '<p lang="el" dir="ltr">Καλημέρα</p>',
    '<p style="text-align: center">Older editors left out the semicolon</p>',
    '<table style="min-width: 50px"><colgroup><col style="min-width: 25px"></colgroup></table>',
    "<p>a<br/>b<br />c</p>",
    '<span style="font-weight: 700; font-style: italic">Bold</span>',
    '<img src="/api/media/11111111-1111-4111-8111-111111111111" alt="Map">',
  ])
    assert.equal(cleanHtml(same), same);
});

test("tags and attributes the editor does not know go, their text stays", () => {
  for (const [html, clean] of [
    ["<p onclick=x()>a</p>", "<p>a</p>"],
    ["<font color=red>a</font>", "a"],
    ["<form><input><label>a</label></form>", "a"],
    ["<script>x()</script><p>a</p>", "<p>a</p>"],
    ["<svg><text>x</text></svg><p>a</p>", "<p>a</p>"],
    // A stray tag must not take the rest of the chapter with it.
    ["<svg><p>a</p>", "<p>a</p>"],
    ["<p>a<iframe>b</p><p>c</p>", "<p>ab</p><p>c</p>"],
    ['<a href="javascript:x()">a</a>', "<a>a</a>"],
    ['<a href="&#106;avascript:x()">a</a>', "<a>a</a>"],
    [
      '<a class="overlay" href="https://example.com/">a</a>',
      '<a href="https://example.com/">a</a>',
    ],
    [
      '<p style="text-align: center; position: fixed">a</p>',
      '<p style="text-align: center">a</p>',
    ],
    ['<P ALIGN=center TITLE="b">a</P>', '<p align="center">a</p>'],
    ["<p dir=rtl dir=ltr>a</p>", '<p dir="rtl">a</p>'],
    ["<!-- note --><p>a</p>", "<p>a</p>"],
    ["<p>a < b</p>", "<p>a &lt; b</p>"],
  ])
    assert.equal(cleanHtml(html), clean, html);
});

test("nothing that runs or loads survives, whatever the input", () => {
  for (const html of [...hostile, ...scrambled(20000)]) {
    const clean = cleanHtml(html);
    assert.equal(cleanHtml(clean), clean, html);
    // Everything that starts a tag is a known tag.
    for (const [, tag] of clean.matchAll(/<\/?([a-z][^\s/>]*)/gi))
      assert.match(
        tag,
        /^(?:p|a|del|span|table|td|h[1-6]|li|[uo]l|br|b|i|s|em|u|sub|sup)$/,
        html,
      );
    assert.doesNotMatch(
      clean.replace(/"[^"]*"|'[^']*'/g, ""),
      /<[^>]*\son\w+/i,
      html,
    );
  }
});

test("long hostile input takes time in proportion to its length", () => {
  const parts = [
    "<",
    "<p ",
    "<svg>",
    "</svg>",
    '<p a="',
    "<p a='",
    "<!--",
    "<script>",
    "<style",
    "&",
    "<p>",
  ];
  for (const part of parts)
    for (const [before, after] of [
      ["", ""],
      ["<p ", ">"],
      ['<p title="', '">'],
      ['<p style="', '">'],
      ['<a href="https://', '">'],
    ]) {
      const start = performance.now();
      cleanHtml(before + part.repeat(5e5 / part.length) + after);
      const ms = performance.now() - start;
      assert.ok(ms < 4000, before + part + " took " + Math.round(ms) + " ms");
    }
});

const first = (p: Project) => p.acts[0].chapters[0].scenes[0];
test("only changed scenes are cleaned, in every place that holds text", () => {
  const dirty = "<p onclick=x()>a</p>",
    clean = "<p>a</p>";
  const project = blank();
  Object.assign(first(project), {
    html: true,
    body: dirty,
    tracking: { author: "a", date: "d", body: dirty, html: true },
    drafts: [
      { id: "d", title: "", body: dirty, html: true },
      { id: "e", title: "", body: dirty, html: false },
    ],
  });
  const deleted = { ...newScene(), html: true, body: dirty };
  project.trash = [
    { id: "t", kind: "Scene", parent: "", index: 0, item: deleted },
  ];
  project.acts[0].chapters[0].scenes.push({ ...newScene(), body: "Plain" });
  const before = JSON.stringify(project);
  const next = cleanProject(project);
  assert.equal(JSON.stringify(project), before);
  assert.equal(first(next).body, clean);
  assert.equal(first(next).tracking!.body, clean);
  // Plain text is text, whatever it looks like.
  assert.deepEqual(
    first(next).drafts!.map((d) => d.body),
    [clean, dirty],
  );
  assert.equal((next.trash![0].item as typeof deleted).body, clean);
  assert.equal(
    next.acts[0].chapters[0].scenes[1],
    project.acts[0].chapters[0].scenes[1],
  );
  assert.equal(cleanProject(next), next);
  // A scene from before this rule waits until somebody edits it.
  assert.equal(first(cleanProject(copy(project), project)).body, dirty);
  // Plain text that turns into HTML is new HTML.
  const plain = copy(project);
  Object.assign(first(plain), { html: false, tracking: undefined, drafts: [] });
  assert.equal(first(cleanProject(copy(project), plain)).body, clean);
});

test("every way to store a scene cleans it and tells the client", async () => {
  const app = await startApp();
  try {
    const owner = await app.login();
    const dirty = '<p onclick="x()">a</p><script>x()</script>',
      clean = "<p>a</p>";
    const read = async (book = "main") =>
      (await app.call("/api/project?book=" + book, owner)).json();
    const put = async (body: unknown) =>
      (await app.call("/api/project", owner, body, "PUT")).json();
    const change = (body: string, base: Project) => {
      const next = copy(base);
      first(next).body = body;
      return diff(base, next);
    };
    const now = await read();
    Object.assign(first(now.project), { html: true, body: dirty });
    const saved = await put({ rev: now.rev, project: now.project });
    assert.equal(first(saved.project).body, clean);
    assert.equal(first((await read()).project).body, clean);
    const patched = await put({
      rev: saved.rev,
      patch: change(dirty + "<p>b</p>", saved.project),
    });
    assert.equal(first(patched.project).body, clean + "<p>b</p>");
    // Nothing to correct: the answer stays short.
    const quiet = await put({
      rev: patched.rev,
      patch: change("<p>c</p>", patched.project),
    });
    assert.deepEqual(Object.keys(quiet), ["rev"]);
    // A project from a file.
    const portable = await (await app.call("/api/portable", owner)).json();
    first(portable.project).body = dirty;
    const made = await app.call("/api/projects/portable", owner, portable);
    assert.equal(made.status, 200);
    const { id } = await made.json();
    assert.equal(first((await read(id)).project).body, clean);
  } finally {
    await app.stop();
  }
});

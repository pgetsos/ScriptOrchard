import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanHtml } from "../shared/clean.ts";
import { blank, newScene } from "../shared/model.ts";
import { noteParts, pictureParts, separateNotes } from "../shared/noteParts.ts";
import { everyWord, htmlNotes, htmlText, wordCount } from "../shared/text.ts";
import {
  compile,
  corpus,
  findIn,
  replaceAll,
  replaceInHTML,
  search,
} from "../src/find.ts";
import { withOriginals } from "../src/originals.ts";
import { mergeRevision, planRevision, splitBlocks } from "../src/revision.ts";
import { notesBefore } from "../src/sceneText.ts";
import { assemble, compareVersions } from "../src/tracked.ts";
import { picture, sceneHtml } from "./figures-and-notes.ts";
import { random } from "./random.ts";

const note = (id: string, text: string) =>
  `<span data-footnote="${id.padEnd(8, "0")}">${text}</span>`;
const figure = (alt: string, caption = "") =>
  `<figure><img src="/api/media/${picture}" alt="${alt}">${caption && `<figcaption>${caption}</figcaption>`}</figure>`;
const compare = (a: string, b: string) =>
  compareVersions(a, b, { html: true, limit: 20_000 });
const labels = (a: string, b: string) =>
  compare(a, b).changes.map((x) => x.label);

test("search finds words in footnotes and descriptions, and around them", () => {
  const html =
    `<p>The old lan${note("a", "A <em>sto</em>rm lantern")}tern went out.</p>` +
    figure("A &quot;lantern&quot; &amp; a door", "Their lantern");
  const re = compile("lantern")!;
  assert.deepEqual(
    findIn(html, true, re).map((x) => x.before + "|" + x.after),
    ["The old | went out.", "A storm |", 'A "|" & a door', "Their |"],
  );
  const places: number[] = [];
  const all = replaceInHTML(html, re, 'the "big" <lamp>', {}, undefined, (m) =>
    places.push(m.from),
  );
  assert.equal(all.count, 4);
  assert.deepEqual(
    htmlNotes(all.html).map((x) => x.text),
    ['A storm the "big" <lamp>'],
  );
  assert.equal(cleanHtml(all.html), all.html);
  assert.match(
    all.html,
    /alt="A &quot;the &quot;big&quot; ‹lamp›&quot; &amp; a door"/,
  );
  assert.match(all.html, /^<p>The old the "big" &lt;lamp&gt;<span/);
  // Comments stay with the running text. Nothing else moves them.
  assert.equal(places.length, 2);
  // Each match can be left out by its number.
  const second = replaceInHTML(html, re, "lamp", {}, (n) => n === 1);
  assert.equal(
    second.html,
    html
      .replace("storm lantern", "storm lamp")
      .replace("<em>sto</em>rm lantern", "<em>sto</em>rm lamp"),
  );
  // Words don't run on from the text into a note.
  assert.equal(findIn(html, true, compile("lanA")!).length, 0);
});

test("find and replace in the project reads the notes of every scene", () => {
  const p = blank();
  const [scene] = p.acts[0].chapters[0].scenes;
  scene.html = true;
  scene.body =
    `<p>Ann waved.${note("a", "Ann is short for Annika.")}</p>` +
    figure("Ann at the gate");
  assert.equal(search(corpus(p), "Ann", { wholeWord: true }).total, 3);
  replaceAll(p, "Ann", { wholeWord: true }, "Bea");
  const [now] = p.acts[0].chapters[0].scenes;
  assert.equal(
    now.body,
    `<p>Bea waved.${note("a", "Bea is short for Annika.")}</p>` +
      figure("Bea at the gate"),
  );
});

test("a footnote is one change, and so is a picture", () => {
  const plain = "<p>The lantern went out.</p>",
    noted = `<p>The lantern${note("a", "A storm lantern.")} went out.</p>`,
    other = `<p>The lantern${note("a", "A brass lantern.")} went out.</p>`;
  assert.deepEqual(labels(plain, noted), ["Footnote added"]);
  assert.deepEqual(labels(noted, plain), ["Footnote removed"]);
  assert.deepEqual(labels(noted, other), ["Footnote changed"]);
  assert.match(compare(noted, other).changes[0].before, /A storm lantern/);
  assert.deepEqual(labels(plain, plain + figure("A door")), ["Picture added"]);
  assert.deepEqual(labels(figure("A door"), figure("A gate")), [
    "Picture changed",
  ]);
  // A sentence can change around a footnote that stays.
  const moved = compare(noted, noted.replace("went out", "burned down"));
  assert.equal(moved.changes.length, 1);
  assert.equal(
    assemble(moved.nodes, () => true, true),
    noted.replace("went out", "burned down"),
  );
});

test("accepting and rejecting never cuts a footnote", () => {
  for (let seed = 1; seed <= 60; seed++) {
    const r = random(seed);
    const a = sceneHtml(r);
    // Another version with some notes, words and pictures gone or changed.
    let b = a;
    for (const part of noteParts(a).toReversed())
      if (r.chance(0.4))
        b =
          b.slice(0, part.from) +
          (r.chance(0.5) ? "" : part.html.replace("</span>", " more</span>")) +
          b.slice(part.to);
    b = b.replace(/tide|road/g, (x) => (r.chance(0.3) ? "sea" : x));
    if (r.chance(0.5)) b += sceneHtml(r);
    const c = compare(a, b);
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
    const whole = new Set(
      [...noteParts(a), ...noteParts(b)].map((x) => x.html),
    );
    for (let i = 0; i < 6; i++) {
      const picked = separateNotes(
        assemble(c.nodes, () => r.chance(0.5), false),
      );
      const ids = noteParts(picked).map((x) => x.id);
      assert.equal(new Set(ids).size, ids.length, "seed " + seed);
      for (const part of noteParts(picked))
        assert.ok(
          whole.has(part.html) ||
            [...whole].some(
              (x) =>
                x.split(">").slice(1).join() ===
                part.html.split(">").slice(1).join(),
            ),
          "seed " + seed + ": " + part.html,
        );
    }
  }
});

test("two footnotes with one id get their own", () => {
  const twice = `<p>a${note("a", "one")} b${note("a", "one")} c${note("b", "two")}</p>`;
  const parts = noteParts(separateNotes(twice));
  assert.equal(parts[0].id, "a0000000");
  assert.notEqual(parts[1].id, "a0000000");
  assert.equal(parts[2].id, "b0000000");
  assert.equal(htmlNotes(separateNotes(twice))[1].text, "one");
  const fine = `<p>a${note("a", "one")}</p>`;
  assert.equal(separateNotes(fine), fine);
});

test("damaged HTML doesn't hold up the search for notes and pictures", () => {
  for (const piece of [
    '<span data-footnote="aaaaaaaa">',
    "<figure>",
    '<img alt="',
    "<figure><img ",
    "</span>",
  ]) {
    const start = performance.now(),
      html = piece.repeat(40_000);
    noteParts(html);
    pictureParts(html);
    separateNotes(html);
    findIn(html, true, compile("x")!);
    assert.ok(performance.now() - start < 3000, piece);
  }
});

test("a revision keeps the footnotes and pictures of the scene", () => {
  const original =
    `<p>The lantern${note("a", "A <em>storm</em> lantern.")} went out.</p>` +
    figure("A door", "The door") +
    `<p>Rain fell.${note("b", "All night.")} He slept.</p><p>End.</p>`;
  const html = (text: string) =>
    text
      .split(/\n{2,}/)
      .filter((x) => x.trim())
      .map((x) => `<p>${x.trim()}</p>`)
      .join("");
  const answer = (text: string) =>
    mergeRevision(
      planRevision(
        splitBlocks(original),
        splitBlocks(withOriginals(text, original, html)),
      ),
      () => true,
      original,
    );
  const media = `![A door](/api/media/${picture})`;
  // A model that keeps the signs.
  assert.equal(
    answer(
      `The lamp[^1] went out.\n\n${media}\n\nThe door\n\nRain fell.[^2] He slept.\n\nEnd.\n\n[^1]: A storm lantern.\n\n[^2]: All night.`,
    ),
    original.replace("The lantern<", "The lamp<"),
  );
  // One that forgets them, and one that makes up others.
  for (const text of [
    "The lamp went out.\n\nRain fell. He slept badly.\n\nEnd.",
    `The lamp[^7] went out.[^1][^1]\n\n![Cat](/api/media/00000000-made-up)\n\nRain fell. He slept badly.\n\nEnd.`,
  ]) {
    const result = answer(text);
    assert.deepEqual(
      noteParts(result)
        .map((x) => x.html)
        .sort(),
      noteParts(original)
        .map((x) => x.html)
        .sort(),
    );
    assert.equal(pictureParts(result).length, 1);
    assert.equal(pictureParts(result)[0].html, figure("A door", "The door"));
    assert.ok(!/\[\^|made-up|[\ue000-\ue002]/.test(result), result);
    assert.equal(cleanHtml(result), result);
  }
  // Only changed passages are touched.
  assert.equal(
    answer(
      `The lantern[^1] went out.\n\n${media}\n\nThe door\n\nRain fell.[^2] He slept.\n\nEnd.`,
    ),
    original,
  );
  // A paragraph right below the notes belongs to the scene, a wrapped note
  // doesn't.
  assert.equal(
    answer(
      `The lantern[^1] went out.\n\n${media}\n\nThe door\n\nRain fell.[^2] He slept.\n\n[^1]: A *storm*\nlantern.\n[^2]: All night.\nThe end came.`,
    ),
    original.replace("<p>End.</p>", "<p>The end came.</p>"),
  );
});

test("names and searches read notes, counts don't", () => {
  const scene = {
    body: `<p>The lantern${note("a", "Lit by Ann.")} went out.</p>`,
    html: true,
  };
  assert.equal(wordCount(scene), 4);
  assert.equal(everyWord(scene).trim(), "The lantern went out.\n\nLit by Ann.");
  assert.equal(htmlText(scene.body).trim(), "The lantern went out.");
  assert.equal(everyWord({ body: "Plain", html: false }), "Plain");
});

test("the numbers of footnotes go on through a chapter", () => {
  const p = blank();
  const scenes = [1, 2, 3].map((n) => ({
    ...newScene(),
    html: true,
    body: `<p>x${note("n" + n, "a")}${note("m" + n, "b")}</p>`,
  }));
  p.acts[0].chapters[0].scenes = scenes;
  assert.deepEqual(
    scenes.map((x) => notesBefore(p, x.id)),
    [0, 2, 4],
  );
  assert.equal(notesBefore(p, "gone"), 0);
});

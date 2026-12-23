import assert from "node:assert/strict";
import { test } from "node:test";
import * as Y from "yjs";
import { hold, rewrite } from "../src/sharedText.ts";

/** Two writers with the same shared text. */
function pair(start: string) {
  const docs = [new Y.Doc(), new Y.Doc()],
    [a, b] = docs.map((doc) => doc.getText("note"));
  a.insert(0, start);
  const meet = () => {
    const [x, y] = docs.map((doc) => Y.encodeStateAsUpdate(doc));
    Y.applyUpdate(docs[0], y);
    Y.applyUpdate(docs[1], x);
    assert.equal(a.toString(), b.toString());
    return a.toString();
  };
  meet();
  return { a, b, meet };
}
const type = (text: Y.Text, letters: string, at = () => text.length) => {
  for (const letter of letters) {
    const now = text.toString(),
      place = at();
    rewrite(text, now.slice(0, place) + letter + now.slice(place));
  }
};

test("two people who write in one note at the same time keep their words", () => {
  const { a, b, meet } = pair("Start.");
  type(a, " Anna writes here a while.");
  type(b, " Bruno does the same now.");
  const both = meet();
  assert.ok(both.startsWith("Start."), both);
  assert.ok(both.includes(" Anna writes here a while."), both);
  assert.ok(both.includes(" Bruno does the same now."), both);
});

test("a letter goes to the caret, not behind the same letter of others", () => {
  const { a, b, meet } = pair("Start. ");
  rewrite(b, "Start. H");
  meet();
  // The caret stands before her "H", and his word begins with one too.
  rewrite(a, "Start. HH", 1);
  rewrite(b, "Start. Hers");
  rewrite(a, "Start. HiH", 1);
  assert.equal(meet(), "Start. HiHers");
  // Tags don't count as letters, line breaks do.
  rewrite(a, "Start.<br><em>aa</em>");
  rewrite(a, "Start.<br><br><em>aa</em>", 3);
  assert.equal(a.toString(), "Start.<br><br><em>aa</em>");
});

test("the caret stays at its letter while others write around it", () => {
  const { a, b, meet } = pair("Start.");
  rewrite(a, "Start. ");
  rewrite(b, "Start. ");
  // Two spaces look alike. Each caret stays behind its own.
  const carets = [hold(a, 7), hold(b, 7)];
  meet();
  const places = carets.map((x) => x());
  assert.deepEqual([...places].sort(), [7, 8]);
  // Entities, characters of two halves and line breaks count like in the text.
  rewrite(a, "<em>&amp;🍋<br>x</em>y");
  const caret = hold(a, 4);
  rewrite(a, "One <em>&amp;🍋<br>x</em>y");
  assert.equal(caret(), 8);
});

test("formatting and signs in a shared note stay whole", () => {
  const { a, b, meet } = pair("Salt &amp; <em>pepper</em> 🍋.");
  rewrite(a, "Salt &lt; <strong>pepper</strong> 🍊.");
  rewrite(b, "Sea salt &amp; <u>pepper</u> 🍋!");
  const both = meet();
  // Every "<" begins a tag that is known, every "&" an entity.
  assert.doesNotMatch(
    both.replace(/<\/?(?:em|strong|u)>|&(?:amp|lt);/g, ""),
    /[<>&]/,
  );
  // No character is cut in half.
  assert.doesNotThrow(() => encodeURIComponent(both));
  assert.match(both, /pepper/);
  // Without anyone else the text is exactly the new one.
  for (const next of ["", "One", "<em>One</em> two 🍋🍊", "🍊 two"]) {
    rewrite(a, next);
    assert.equal(a.toString(), next);
  }
});

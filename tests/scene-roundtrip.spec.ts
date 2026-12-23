import { cleanHtml } from "../shared/clean";
import { htmlNotes, htmlText } from "../shared/text";
import { expect, test } from "./desk";
import { sceneHtml, throughEditor } from "./figures-and-notes";
import { random } from "./random";

/** Where two texts part, which is easier to read than both of them. */
function difference(a: string, b: string) {
  if (a === b) return "";
  let at = 0;
  while (a[at] === b[at]) at++;
  const part = (x: string) => x.slice(Math.max(0, at - 60), at + 90);
  return `${part(a)}\n  is not\n${part(b)}`;
}

test("random scenes with pictures and notes survive editor and cleaner", async ({
  desk,
}) => {
  const seed = Number(process.env.SEED) || Math.floor(Math.random() * 1e9);
  const r = random(seed);
  const scenes = Array.from({ length: 400 }, () => sceneHtml(r));
  const written = await throughEditor(desk.page, scenes);
  const cleaned = written.map(cleanHtml);
  const again = await throughEditor(desk.page, cleaned);
  for (const [i, html] of written.entries()) {
    const about = `seed ${seed}, scene ${i}`;
    // The cleaner on the server doesn't touch what the editor writes.
    expect(difference(cleaned[i], html), about).toBe("");
    expect(difference(again[i], html), about).toBe("");
    // No word, no note and no picture went missing on the way.
    const text = (x: string) => htmlText(x).replace(/\s+/g, " ").trim();
    expect(difference(text(html), text(scenes[i])), about).toBe("");
    expect(htmlNotes(html), about).toEqual(htmlNotes(scenes[i]));
    const pictures = (x: string) => x.match(/<figure.*?<img.*?>/gs) ?? [];
    expect(pictures(html), about).toEqual(pictures(scenes[i]));
  }
});

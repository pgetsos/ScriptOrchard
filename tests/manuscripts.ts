import {
  blank,
  newAct,
  newChapter,
  newScene,
  type Project,
  type Scene,
} from "../shared/model.ts";

/** A small PNG and JPEG that readers accept. */
export const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

const scene = (body: string, more: Partial<Scene> = {}): Scene => ({
  ...newScene(),
  body,
  html: body.startsWith("<"),
  ...more,
});
/** Every kind of formatting the editor can store. */
export const formatted =
  "<p>She was <em>very</em> tired, he said <strong><em>furious</em></strong> [ok] *not a list* a_b.</p>" +
  "<h1>A letter</h1><h3>Below it</h3>" +
  '<p style="text-align: center">Centred <u>under</u> <s>struck</s> H<sub>2</sub>O x<sup>2</sup> <mark>marked</mark> <code>code &lt;b&gt;</code></p>' +
  '<p style="text-align: right"><a href="https://example.com/a?b=1&amp;c=[2]">a link</a> &amp; more</p>' +
  "<p>First line<br>second line</p>" +
  '<ul><li><p>One</p><ol start="4"><li><p>Four</p></li><li><p>Five</p><p>More of five</p></li></ol></li><li><p>Two</p></li></ul>' +
  "<blockquote><p>Quoted words</p><p>and more</p></blockquote>" +
  "<hr>" +
  "<pre><code>let x = 1;\n  if (x &lt; 2) y();</code></pre>" +
  '<table><tbody><tr><th colspan="2"><p>Head</p></th></tr><tr><td><p>a</p></td><td><p>b</p></td></tr><tr><td rowspan="2"><p>tall</p></td><td><p>c</p></td></tr><tr><td><p>d</p></td></tr></tbody></table>' +
  '<p>kept<del data-author="A" data-date="1"> gone</del><ins data-author="A" data-date="1"> added</ins></p>' +
  '<p lang="el">Μια λέξη</p>';
export const scripts = {
  polytonic: "Μῆνιν ἄειδε θεὰ Πηληϊάδεω Ἀχιλῆος οὐλομένην, ἣ μυρί’ Ἀχαιοῖς",
  polish: "Zażółć gęślą jaźń, „powiedział” – Łódź",
  cyrillic: "Съешь же ещё этих мягких французских булок. Ґанок і їжак",
  hebrew: "שלום (עולם) 123 abc, מה שלומך?",
  arabic: "السلام عليكم (كيف حالك) 2026 يا صديقي؟",
  chinese: "我喜欢写小说。“你呢？”他问道。",
  japanese: "私は小説を書く。「君は？」と彼は聞いた。",
  korean: "나는 소설을 쓴다. “너는?” 그가 물었다.",
  thai: "ฉันรักการเขียนนวนิยายและการอ่านหนังสือ",
  emoji: "Hello 😀 👍🏽 👩‍🚀 ❤️ ★",
};
/** Two acts with every kind of formatting and writing system. */
export function everything(): Project {
  const p = blank();
  p.title = "Tides & <Lanterns>";
  p.author = "Mara O’Neill";
  p.language = "en-GB";
  p.publishing = {
    contact: "Mara O’Neill\n1 Harbour Road\nmara@example.com",
    copyright: "© 2026 Mara O’Neill\nAll rights reserved.",
    dedication: "For Ann,\nwho waited",
    isbn: "978-3-16-148410-0",
  };
  p.acts = [
    {
      ...newAct(),
      title: "Arrival",
      chapters: [
        {
          ...newChapter(),
          title: "The gate",
          scenes: [
            scene(formatted, { title: "Dawn" }),
            scene("Some *soft* and **loud** and ***both***.\n\n- a\n- b"),
          ],
        },
        {
          ...newChapter(),
          scenes: [
            scene(
              Object.values(scripts)
                .map((text) => "<p>" + text + "</p>")
                .join(""),
            ),
          ],
        },
      ],
    },
    {
      ...newAct(),
      chapters: [
        {
          ...newChapter(),
          title: "\u0000Bad \ufffe name & more",
          scenes: [
            scene(
              "INT. HOUSE - NIGHT\n\nSAM\n(low)\nHello\nthere.\n\nHe waits.",
            ),
            scene(""),
          ],
        },
      ],
    },
  ];
  return p;
}
export function written(title: string, body: string, language?: string) {
  const p = blank();
  p.title = title;
  if (language) p.language = language;
  p.acts[0].chapters[0].scenes[0] = scene(body);
  return p;
}
/** A long book of plain prose. */
export function longBook(words: number, chapters = 30): Project {
  const p = blank();
  p.title = "A long tide";
  p.author = "Mara O’Neill";
  const vocabulary =
    "the tide turned before dawn and nobody on the harbour wall saw the lantern go out except Mara who had been counting ships since midnight with a pencil and an old map she did not trust".split(
      " ",
    );
  let n = 0;
  const paragraph = (size: number) => {
    let text = "";
    for (let i = 0; i < size; i++, n++) {
      const word = vocabulary[(n * 7 + (n >> 4)) % vocabulary.length];
      text += (i ? " " : "") + (n % 37 ? word : "<em>" + word + "</em>");
    }
    return "<p>“" + text[0].toUpperCase() + text.slice(1) + ",” she said.</p>";
  };
  const each = Math.ceil(words / chapters / 3 / 62);
  p.acts[0].chapters = Array.from({ length: chapters }, (_, i) => ({
    ...newChapter(),
    title: i % 3 ? "" : "Watch " + (i + 1),
    scenes: Array.from({ length: 3 }, () =>
      scene(Array.from({ length: each }, () => paragraph(60)).join("")),
    ),
  }));
  return p;
}

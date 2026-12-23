// Texts of the interface in other languages: src/i18n.ts and ci/i18n.mjs.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { createElement as h, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  answer,
  english,
  message,
  problem,
  refusal,
  type Message,
} from "../shared/message.ts";
import { notices } from "../shared/exports.ts";
import { T, plural, remember, speak, t } from "../src/i18n.ts";
import { compare as sorted, day, decimal, list } from "../src/dates.ts";
import { noticeText } from "../src/fileNotices.ts";
import { pseudo } from "../src/pseudo.ts";
const { compare, read, readStyles } = await import(String("../ci/i18n.mjs"));

afterEach(() => speak("en"));
const scenes = { one: "{n} scene", other: "{n} scenes" };

test("English needs no translations, and stands in for a missing one", () => {
  assert.equal(t("Moved {name}", { name: "Act 1" }), "Moved Act 1");
  assert.equal(plural(1, scenes), "1 scene");
  assert.equal(plural(1234, scenes), "1,234 scenes");
  speak("el", { Save: "Αποθήκευση", Empty: "" });
  assert.equal(t("Save"), "Αποθήκευση");
  assert.equal(t("Not translated yet"), "Not translated yet");
  assert.equal(t("Empty"), "Empty");
  assert.equal(plural(3, scenes), "3 scenes");
  // Names of things every object has are not translations.
  for (const word of ["constructor", "toString", "__proto__"])
    assert.equal(t(word), word);
});

test("each language has its own forms for a number", () => {
  const forms = (code: string, words: Record<string, string>) => {
    speak(
      code,
      Object.fromEntries(
        Object.entries(words).map(([k, v]) => ["{n} scenes|" + k, v]),
      ),
    );
    return (n: number) => plural(n, scenes);
  };
  const greek = forms("el", { one: "{n} σκηνή", other: "{n} σκηνές" });
  assert.deepEqual([0, 1, 2, 1234].map(greek), [
    "0 σκηνές",
    "1 σκηνή",
    "2 σκηνές",
    "1.234 σκηνές",
  ]);
  const polish = forms("pl", {
    one: "{n} scena",
    few: "{n} sceny",
    many: "{n} scen",
    other: "{n} sceny",
  });
  assert.deepEqual([1, 2, 5, 12, 22].map(polish), [
    "1 scena",
    "2 sceny",
    "5 scen",
    "12 scen",
    "22 sceny",
  ]);
  const arabic = forms("ar-u-nu-latn", {
    zero: "zero",
    one: "one",
    two: "two",
    few: "few {n}",
    many: "many {n}",
    other: "other {n}",
  });
  assert.deepEqual([0, 1, 2, 3, 11, 100].map(arabic), [
    "zero",
    "one",
    "two",
    "few 3",
    "many 11",
    "other 100",
  ]);
  // A form that is missing takes the general one.
  assert.equal(forms("pl", { other: "{n} sceny" })(5), "5 sceny");
});

test("what a writer typed is never read as part of a sentence", () => {
  assert.equal(
    t("Moved {name} to {place}", { name: "{place}", place: "<1>$&</1>" }),
    "Moved {place} to <1>$&</1>",
  );
  // Neither is a name the sentence has and the call doesn't.
  assert.equal(t("Hello {constructor}", {}), "Hello {constructor}");
  speak("el", { "Moved {name}": "Μετακινήθηκε: {name} {other}" });
  assert.equal(
    t("Moved {name}", { name: "Σκηνή" }),
    "Μετακινήθηκε: Σκηνή {other}",
  );
});

test("a sentence keeps its elements in any order", () => {
  const show = (props: ComponentProps<typeof T>) =>
    renderToStaticMarkup(h(T, props));
  const props = {
    text: "Open <1>{name}</1> in <2>Settings</2> now<3/>",
    values: { name: "<b>The Tide</b> <2>x</2>" },
    parts: { 1: h("em"), 2: h("strong"), 3: h("br") },
  };
  const name = "&lt;b&gt;The Tide&lt;/b&gt; &lt;2&gt;x&lt;/2&gt;";
  assert.equal(
    show(props),
    `Open <em>${name}</em> in <strong>Settings</strong> now<br/>`,
  );
  speak("el", {
    [props.text]: "<3/>Στις <2>Ρυθμίσεις, <1>{name}</1></2>",
  });
  assert.equal(
    show(props),
    `<br/>Στις <strong>Ρυθμίσεις, <em>${name}</em></strong>`,
  );
  // Broken tags are shown, and unknown ones keep their words.
  speak("el", { [props.text]: "<1>α</2> <9>β</9><8/>" });
  assert.equal(show(props), "&lt;1&gt;α&lt;/2&gt; β");
  speak("en");
  assert.equal(
    show({
      text: { one: "<1>{n}</1> scene", other: "<1>{n}</1> scenes" },
      n: 1200,
      parts: { 1: h("b") },
    }),
    "<b>1,200</b> scenes",
  );
});

test("a message of the server is translated by its text", () => {
  const text = "You have {n} tokens already.";
  const body = refusal(text, { n: 1200 });
  assert.equal(body.error, "You have 1,200 tokens already.");
  const error = problem(text, { n: 1200 }, RangeError);
  assert.ok(error instanceof RangeError);
  assert.deepEqual(answer(error), body);
  assert.deepEqual(answer(Error("Stop")), { error: "Stop" });
  assert.equal(t(error), "You have 1,200 tokens already.");
  speak("el", {
    [text]: "Έχετε ήδη {n} διακριτικά.",
    Stop: "Διακοπή",
    "{n} scenes|other": "{n} σκηνές",
  });
  assert.equal(t(error), "Έχετε ήδη 1.200 διακριτικά.");
  assert.equal(t(Error("Stop")), "Διακοπή");
  assert.equal(t(Error("The provider said no")), "The provider said no");
  assert.equal(t(message(scenes, { n: 2 })), "2 σκηνές");
  // State keeps the English sentence. It finds its translation again.
  const state = remember({ text, values: { n: 3 } });
  assert.equal(state, "You have 3 tokens already.");
  assert.equal(t(state), "Έχετε ήδη 3 διακριτικά.");
});

test("one word can have two translations", () => {
  speak("el", { Open: "Άνοιγμα", "Open##state": "Ανοιχτό" });
  assert.equal(t("Open"), "Άνοιγμα");
  assert.equal(t("Open", {}, "state"), "Ανοιχτό");
  assert.equal(t("Draft", {}, "state"), "Draft");
});

test("dates, numbers and lists follow the interface", () => {
  speak("el", {}, ["en-GB", "el-CY"]);
  assert.equal(decimal(1234.5), "1.234,5");
  assert.equal(day("2026-11-02"), "2 Νοε 2026");
  assert.equal(day("Year of the Tide"), "Year of the Tide");
  assert.equal(list(["α", "β", "γ"]), "α, β και γ");
  assert.deepEqual(["ω", "Ά", "β", "α"].sort(sorted), ["α", "Ά", "β", "ω"]);
});

test("the invented language covers what Greek covers", () => {
  const texts = pseudo({ "Save {name}": "", "{n} scenes|one": "", "A##b": "" });
  assert.deepEqual(texts, {
    "Save {name}": "⟦Sávé {name} ··⟧",
    "{n} scenes|one": "⟦{n} scénés ···⟧",
    "A##b": "⟦Á ·⟧",
  });
});

const code = (lines: string, file = "src/Page.tsx") =>
  read(file, 'import { t, plural, T } from "./i18n";\n' + lines);
const lefts = (lines: string) =>
  code(lines).left.map((x: { text: string }) => x.text);
const wrongs = (lines: string) =>
  code(lines).wrong.map((x: { why: string }) => x.why.split(".")[0]);

test("the check finds texts that don’t go through t()", () => {
  assert.deepEqual(
    lefts(`const Page = () => (
      <p title="Close it">
        Two
        words <code>npm run</code> {t("Fine")} {open ? "Yes" : t("No")}
        {/* not translated: a name */}
        <b>Fountain</b>
        <option>{x}</option>
      </p>
    );
    const save = () => { notify("Saved"); notify(\`Saved \${n}\`); };
    const n = (5).toLocaleString();`),
    [
      "Close it",
      "Two words",
      "Yes",
      "<option>",
      "Saved",
      "Saved {}",
      "toLocaleString()",
    ],
  );
  assert.deepEqual(
    lefts("try { x(); } catch (e) { say(e.message); say(t(e)); }"),
    ["e.message"],
  );
  // A text can come by way of a variable, and a tag can hold a name.
  assert.deepEqual(
    lefts(`const Page = () => {
      const label = open ? "Hide" : t("Show");
      return (
        <button title={label} aria-label={label}>
          {/* not translated: a name */}
          Fountain
        </button>
      );
    };`),
    ["Hide"],
  );
  assert.equal(readStyles('a {}\n[title="Undo"] {}\n[title] {}').length, 1);
});

test("the check finds texts that are used in a wrong way", () => {
  assert.deepEqual(wrongs('const name = t("Early");'), [
    "t() runs before the language is there",
  ]);
  assert.deepEqual(wrongs('const f = () => t("Delete " + name);'), [
    "a sentence is one text",
  ]);
  assert.deepEqual(wrongs('const f = (t) => t("Delete");'), [
    "a parameter named t hides t()",
  ]);
  assert.deepEqual(
    [
      ...read(
        "src/x.tsx",
        '// i18n\nconst x = { a: "A text", b: { one: "One", other: "{n}s" } };',
      ).keys.keys(),
    ],
    ["A text", "{n}s|"],
  );
  assert.deepEqual(wrongs('const f = () => plural(2, { one: "One" });'), [
    "plural() needs { one, other } with both texts",
  ]);
  // What is saved stays English, in every language.
  assert.deepEqual(
    wrongs('const f = () => s.update((p) => ({ title: t("New scene") }));'),
    ["is saved or sent"],
  );
  assert.deepEqual(
    wrongs('const f = () => api("x", "PUT", { label: t("Restore") });'),
    ["is saved or sent"],
  );
  assert.deepEqual(
    wrongs(`function Page() {
      const [tab, show] = useState("Open tasks");
      show(t("Open tasks"));
      return tab === "Open tasks";
    }`),
    ["code compares this value"],
  );
});

test("the check knows the texts of lists and of the server", () => {
  const keys = (lines: string, file?: string) => [
    ...code(lines, file).keys.keys(),
  ];
  assert.deepEqual(
    keys(`// i18n: name
      const list = [{ name: "Two words", id: "Not this" }];
      // i18n
      const kinds = ["Objects/Items", "src/main.tsx"];
      // i18n: keys
      const roles = { viewer: ["read"] };`),
    ["Two words", "Objects/Items", "viewer"],
  );
  assert.deepEqual(
    keys(
      `const busy = "Try later.";
      const stop = () => { throw problem("Use {n}.", { n: 2 }); };
      const no = () => res.json({ error: busy });
      // not translated: for the terminal
      const never = () => { throw Error("Set it."); };`,
      "server/x.ts",
    ),
    ["Use {n}.", "Try later."],
  );
});

test("a translation has the placeholders and tags of the English text", () => {
  const { keys } = code(`const f = () => [
    t("Moved {name}"), t("Open <1>it</1>"), t("Save"), plural(2, ${JSON.stringify(scenes)})
  ];`);
  const good = {
    "Moved {name}": "Μετακινήθηκε: {name}",
    "Open <1>it</1>": "<1>Άνοιγμα</1>",
    Save: "Αποθήκευση",
    "{n} scenes|one": "μία σκηνή",
    "{n} scenes|other": "{n} σκηνές",
  };
  const none = { problems: [], missing: [], unused: [] };
  assert.deepEqual(compare(keys, "el", good), none);
  const bad = compare(keys, "el", {
    ...good,
    "Moved {name}": "Μετακινήθηκε: {nmae}",
    "Open <1>it</1>": "</1>Άνοιγμα<1>",
    "{n} scenes|other": "σκηνές",
    Save: " ",
    Gone: "Χάθηκε",
  });
  assert.deepEqual(bad.problems, [
    "{nmae} is not in the English text: Moved {name}",
    "{name} is missing: Moved {name}",
    "the tags differ: Open <1>it</1>",
    "{n} is missing: {n} scenes|other",
  ]);
  assert.deepEqual([bad.missing, bad.unused], [["Save"], ["Gone"]]);
  // Polish needs forms that English and Greek don't have.
  assert.deepEqual(compare(keys, "pl", good).missing, [
    "{n} scenes|few",
    "{n} scenes|many",
  ]);
});

test("every sentence about an exported file is found again", () => {
  const all = Object.values<Message["text"]>(notices),
    greek: Record<string, string> = {};
  for (const [i, text] of all.entries()) {
    const said = `Πρόταση ${i}, {n}, {signs}.`;
    if (typeof text === "string") greek[text] = said;
    else
      for (const form of ["one", "other"])
        greek[text.other + "|" + form] = said;
  }
  const said = (n: number) =>
    all.map((text) => english({ text, values: { n, signs: "Ա ." } })).join(" ");
  for (const n of [1, 2, 1234]) {
    assert.equal(noticeText(said(n)), said(n));
    speak("el", greek);
    const sentences = noticeText(said(n)).match(/Πρόταση \d+/g);
    assert.deepEqual(
      sentences,
      all.map((_, i) => "Πρόταση " + i),
    );
    if (n > 1000) assert.ok(noticeText(said(n)).includes("1.234, Ա .."));
    speak("en");
  }
  // What only a newer server says stays as it is.
  speak("el", greek);
  assert.equal(
    noticeText(notices.names + " Something new."),
    `Πρόταση ${all.indexOf(notices.names)}, 1, {signs}. Something new.`,
  );
});

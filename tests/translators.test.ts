import { test } from "node:test";
import assert from "node:assert/strict";
import { DOMParser, XMLSerializer, type Element } from "@xmldom/xmldom";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { choice, dialogueCsv, freshGame, line } from "../shared/game.ts";
import { applyTranslations, planImport } from "../shared/localization.ts";
import type { Game } from "../shared/model.ts";
import { review } from "../shared/production.ts";
import { gameSchema } from "../shared/schema.ts";
import {
  lossesOf,
  readTranslations,
  translationFormats,
  writeTranslations,
  type TranslationFormat,
} from "../shared/translation/files.ts";
import { signProblems } from "../shared/translation/placeholders.ts";
import { plain, units } from "../shared/translation/units.ts";
import { parseXml, type Tag } from "../shared/translation/xml.ts";
import { nasty, row, within, workbook } from "./hostileFiles.ts";
import { random, type Random } from "./random.ts";

const formats = Object.keys(translationFormats) as TranslationFormat[];
const options = { title: "The tide", source: "en", languages: ["el"] };
const write = (g: Game, format: TranslationFormat, limit?: number) =>
  writeTranslations(g, format, { ...options, ...(limit ? { limit } : {}) });
const read = (g: Game, bytes: Uint8Array) =>
  planImport(g, readTranslations(bytes, "el"));

function story() {
  const g = freshGame();
  const ask = { ...line(""), id: "ask", speaker: "Mira", entry: "Harbour" },
    end = { ...line(""), id: "end", speaker: "Ivo", text: "Goodbye" };
  Object.assign(ask, {
    text: "You owe me {n, plural, one {# coin} other {# coins}}, {name}.",
    direction: "Whispers",
    emotion: "Angry",
  });
  ask.choices = [
    { ...choice(), id: "pay", text: "Here, [b]take it[/b]", target: "end" },
    { ...choice(), id: "no", text: "No" },
  ];
  end.translations = { el: "Αντίο" };
  end.translatedFrom = { el: "Goodbye" };
  g.lines = [ask, end];
  return g;
}
/** Texts made of the signs that mean something to one of the formats. */
function nastyGame(r: Random) {
  const g = freshGame();
  g.lines = Array.from({ length: 4 }, (_, i) => ({
    ...line(""),
    id: "l" + i + nasty(r, 3),
    speaker: nasty(r, 4),
    entry: nasty(r, 4),
    direction: nasty(r),
    text: nasty(r),
    choices: [
      { ...choice(), id: "c" + i, text: nasty(r) },
      { ...choice(), id: "d" + i, text: nasty(r) },
    ],
  }));
  for (const item of g.lines.flatMap((l) => [l, ...l.choices])) {
    if (r.chance(0.3)) continue;
    // The same variables, so that nothing is held back.
    item.translations.el = item.text + "ω";
    if (r.chance(0.5)) item.translatedFrom = { el: item.text };
    if (r.chance(0.3))
      item.approvals = {
        el: { text: item.translations.el, source: item.text },
      };
  }
  return g;
}

for (const format of formats)
  test("Every text comes back from " + translationFormats[format].name, () => {
    for (let seed = 1; seed <= 400; seed++) {
      const g = nastyGame(random(seed));
      assert.equal(gameSchema.safeParse(g).success, true);
      const plan = read(g, write(g, format, seed % 2 ? 9999 : 0));
      const say = "Game " + seed;
      assert.deepEqual(
        [plan.changes, plan.held, plan.broken, plan.unknown, plan.duplicates],
        [[], [], [], [], []],
        say,
      );
      const done = units(g).filter(
        (u) => u.item.text.trim() && plain(u.item.translations.el ?? "").trim(),
      );
      assert.equal(plan.unchanged, done.length, say);
      // The same texts reach an empty project whole.
      const empty = structuredClone(g);
      for (const item of empty.lines.flatMap((l) => [l, ...l.choices]))
        item.translations = {};
      const back = read(empty, write(g, format));
      assert.equal(applyTranslations(empty, back), done.length, say);
      for (const [i, l] of empty.lines.entries())
        if (l.text.trim())
          assert.equal(
            (l.translations.el ?? "").trim(),
            plain(g.lines[i].translations.el ?? "").trim(),
            say,
          );
    }
  });

/** Reads and changes a file the way another program would. */
function inOtherProgram(
  format: TranslationFormat,
  bytes: Uint8Array,
  texts: Record<string, string>,
) {
  const text = strFromU8(bytes);
  if (format === "po") {
    let out = text;
    for (const [id, value] of Object.entries(texts))
      out = out.replace(
        new RegExp(`(msgctxt "${id}"\\nmsgid .*\\nmsgstr ).*`),
        (_all, start: string) => start + JSON.stringify(value),
      );
    // Windows line breaks, and a comment that a tool adds at the end.
    return strToU8(out.replaceAll("\n", "\r\n") + '\r\n#~ msgid "old"\r\n');
  }
  const root = new DOMParser().parseFromString(text, "text/xml");
  const elements = (name: string, from: any = root): Element[] => [
    ...from.getElementsByTagName(name),
  ];
  for (const unit of elements(format === "xliff12" ? "trans-unit" : "unit")) {
    const value = texts[unit.getAttribute("id") ?? ""];
    if (value === undefined) continue;
    let [target] = elements("target", unit);
    if (!target) {
      const [segment] = elements("segment", unit);
      target = root.createElementNS(unit.namespaceURI, "target");
      segment.appendChild(target);
      segment.setAttribute("state", "translated");
    } else target.setAttribute("state", "translated");
    target.textContent = value;
  }
  return strToU8(new XMLSerializer().serializeToString(root));
}
const plural =
  "Μου χρωστάς {n, plural, one {# νόμισμα} other {# νομίσματα}}, {name}.";
for (const format of ["xliff12", "xliff20", "po"] as const)
  test(format + " takes back what a translation program wrote", () => {
    const g = story(),
      file = write(g, format);
    const plan = read(
      g,
      inOtherProgram(format, file, {
        ask: plural,
        pay: "Ορίστε, [b]πάρ’ το[/b]",
        no: "Όχι",
        end: "Γεια",
        speaker_3a_Mira: "Μίρα",
        "speaker:Mira": "Μίρα",
      }),
    );
    assert.deepEqual(plan.broken, []);
    assert.deepEqual(plan.unknown, []);
    assert.equal(applyTranslations(g, plan), 5);
    assert.equal(g.lines[0].translations.el, plural);
    assert.equal(
      g.lines[0].choices[0].translations.el,
      "Ορίστε, [b]πάρ’ το[/b]",
    );
    assert.equal(g.lines[1].translations.el, "Γεια");
    assert.deepEqual(
      g.speakers?.map((s) => [s.text, s.translations]),
      [["Mira", { el: "Μίρα" }]],
    );
    assert.equal(gameSchema.safeParse(g).success, true);
    assert.equal(review(g.lines[0], "el"), "Review");
  });

test("Lines whose source changed keep their translation and are named", () => {
  for (const format of formats) {
    const g = story();
    const file = write(g, format);
    g.lines[1].text = "Farewell";
    g.lines[1].translations.el = "Χαίρε";
    g.lines[1].translatedFrom = { el: "Farewell" };
    const plan = read(g, file);
    assert.deepEqual(plan.changes, [], format);
    assert.deepEqual(
      plan.held.map((c) => [c.id, c.before, c.after, c.source]),
      [["end", "Χαίρε", "Αντίο", "Goodbye"]],
      format,
    );
    assert.equal(applyTranslations(g, plan), 0);
    assert.equal(g.lines[1].translations.el, "Χαίρε");
  }
});

test("A translation that lost a variable or a plural form is named", () => {
  const plurals = "{n, plural, one {# coin} other {# coins}}";
  const good: [string, string, string][] = [
    ["Hi {name}", "{name}, γεια", "el"],
    ["%s has %d%%", "%d%% έχει %s", "el"],
    ["50% done", "50 % fait", "fr"],
    ["[sighs] No", "[soupire] Non", "fr"],
    ["[wave amp=5]Hm[/wave]", "[wave amp=5]Χμ[/wave]", "el"],
    [plurals, "{n, plural, one {# νόμισμα} other {# νομίσματα}}", "el"],
    [plurals, "{n, plural, one {#} few {#} many {#} other {#}}", "pl"],
    [plurals, "{n, plural, other {# 枚}}", "ja"],
    ["{", "{", "el"],
    ["Price: $5", "Τιμή: 5 $", "el"],
  ];
  for (const [source, target, language] of good)
    assert.deepEqual(signProblems(source, target, language), [], target);
  const bad: [string, string, string, RegExp][] = [
    ["Hi {name}", "Γεια", "el", /“{name}” is missing/],
    ["Hi {name}", "Γεια {όνομα}", "el", /“{όνομα}” is not in the source/],
    ["Hi {name}", "{name} {name}", "el", /“{name}” is there too often/],
    ["%1$s and %2$s", "%1$s και %1$s", "el", /“%2\$s” is missing/],
    ["<b>No</b>", "<b>Όχι", "el", /“<\/b>” is missing/],
    ["[b]No[/b]", "Όχι", "el", /“\[b\]” is missing/],
    [plurals, "νομίσματα", "el", /The rule for “n” is missing/],
    [plurals, "{n, plural, one {#} other {#}", "el", /“n” is damaged/],
    [plurals, "{n, plural, ένα {#} other {#}}", "el", /unknown form “ένα”/],
    [plurals, "{n, plural, one {#} other {#}}", "pl", /needs the form “few”/],
    [plurals, "{n, plural, one {#} other {λίγα}}", "el", /“#” is missing/],
    [
      "{g, select, she {her} other {them}}",
      "{g, select, αυτή {την} other {τους}}",
      "el",
      /needs the form “she”/,
    ],
  ];
  for (const [source, target, language, problem] of bad)
    assert.match(signProblems(source, target, language).join(), problem);
  const g = story();
  const csv = 'id,source,el\nask,,x\npay,"Here, [b]take it[/b]",Ορίστε';
  const plan = read(g, strToU8(csv));
  assert.deepEqual(plan.changes.length, 0);
  assert.match(plan.broken.at(-1)!.problems!.join(), /\[b\]/);
  assert.equal(applyTranslations(g, plan), 0);
  assert.equal(applyTranslations(g, { changes: plan.broken }), 2);
});

test("A limit travels with the file and names what is too long", () => {
  for (const format of formats) {
    const g = story();
    g.lines[1].translations = {};
    const from = structuredClone(g);
    from.lines[1].translations.el = "Αντίο και εις το επανιδείν";
    const plan = read(g, write(from, format, 20));
    assert.deepEqual(
      plan.changes.map((c) => [c.id, c.over]),
      [["end", 6]],
      format,
    );
  }
});

test("The context reaches the translator in every format", () => {
  for (const format of formats) {
    const bytes = write(story(), format);
    const text =
      format === "xlsx"
        ? strFromU8(unzipSync(bytes)["xl/worksheets/sheet1.xml"])
        : strFromU8(bytes);
    for (const word of ["Mira", "Harbour", "Whispers", "Angry", "Answer to"])
      assert.ok(text.includes(word), format + " has " + word);
  }
});

test("Files name what they leave out", () => {
  const g = story();
  g.lines[1].text = "x".repeat(40_000);
  g.lines.push({ ...line(""), id: "blank", speaker: "Mira" });
  g.lines.push({ ...line(""), id: "bell", text: "Ding\x07" });
  const named = (format: TranslationFormat) =>
    lossesOf(units(g), format, options).map((l) => [l.reason, l.items.length]);
  assert.deepEqual(named("po"), [
    ["Left out, because there is no text to translate", 1],
    ["Control characters are removed from", 1],
  ]);
  assert.equal(named("xlsx").length, 3);
  assert.equal(read(g, write(g, "xlsx")).unknown.length, 0);
  assert.ok(!strFromU8(write(g, "xliff20")).includes("\x07"));
});

const tags = (root: Tag, name: string): Tag[] =>
  root.children.flatMap((x) =>
    typeof x === "string"
      ? []
      : [...(x.name === name ? [x] : []), ...tags(x, name)],
  );
test("XLIFF files follow the order and names of the standard", () => {
  for (let seed = 1; seed <= 60; seed++) {
    const g = nastyGame(random(seed));
    for (const format of ["xliff12", "xliff20"] as const) {
      const text = strFromU8(write(g, format, 80));
      const root = parseXml(text, { tags: 1e6, depth: 20 });
      const two = format === "xliff20";
      const list = tags(root, two ? "unit" : "trans-unit");
      assert.ok(list.length);
      const ids = list.map((u) => u.attributes.get("id")!);
      assert.equal(new Set(ids).size, ids.length);
      for (const id of ids) assert.match(id, /^[\w.-]+$/);
      const order = two
        ? /^notes (originalData )?segment$/
        : /^source target( note)+$/;
      for (const unit of list) {
        const inside = unit.children.filter((x) => typeof x !== "string");
        assert.match(inside.map((x) => x.name).join(" "), order);
        const codes = tags(unit, "ph").map((x) => x.attributes.get("dataRef"));
        const data = tags(unit, "data").map((x) => x.attributes.get("id"));
        if (two) for (const ref of codes) assert.ok(data.includes(ref));
      }
      // Another reader sees the same texts.
      const other = new DOMParser().parseFromString(text, "text/xml");
      const [a, b] = [
        tags(root, "source").map(function all(x: Tag): string {
          return x.children
            .map((y) => (typeof y === "string" ? y : all(y)))
            .join("");
        }),
        [...(other.getElementsByTagName("source") as any)].map(
          (x) => x.textContent,
        ),
      ];
      assert.deepEqual(a, b);
    }
  }
});
test("The XML reader agrees with xmldom", () => {
  const parts = [
    "<a>",
    "</a>",
    "<b x='1' y=\"&lt;&#x41;\">",
    "</b>",
    "<c/>",
    "text",
    "&amp;&#955;",
    " \r\n ",
    "<!-- - -->",
    "<![CDATA[<a>&amp;]]>",
    "<?pi x?>",
    "&",
    "]]",
    "<",
  ];
  const shape = (x: any): unknown => {
    if (x.nodeType !== 1) return x.data;
    const inside: unknown[] = [];
    for (const child of x.childNodes)
      if (child.nodeType === 1) inside.push(shape(child));
      else if (child.nodeType === 3 || child.nodeType === 4) {
        if (typeof inside.at(-1) === "string")
          inside.push(inside.pop() + child.data);
        else inside.push(child.data);
      }
    return [
      x.nodeName,
      [...x.attributes].map((a) => [a.name, a.value]),
      inside,
    ];
  };
  const mine = (x: Tag): unknown => {
    const inside: unknown[] = [];
    for (const child of x.children)
      if (typeof child !== "string") inside.push(mine(child));
      else if (typeof inside.at(-1) === "string")
        inside.push(inside.pop() + child);
      else inside.push(child);
    return [x.name, [...x.attributes], inside];
  };
  let read = 0;
  for (let seed = 1; seed <= 6000; seed++) {
    const r = random(seed);
    const open: string[] = [];
    let text = "<r>";
    for (let n = r.below(9); n; n--) {
      const part = r.pick(parts);
      text += part;
      if (part === "<a>" || part.startsWith("<b")) open.push(part[1]);
      if (part.startsWith("</")) open.pop();
    }
    text +=
      open
        .reverse()
        .map((x) => `</${x}>`)
        .join("") + "</r>";
    const attempt = (work: () => unknown) => {
      try {
        return work();
      } catch {
        return "refused";
      }
    };
    const expected = attempt(() =>
      shape(
        new DOMParser({
          onError(level) {
            if (level !== "warning") throw Error(level);
          },
        }).parseFromString(text, "text/xml").documentElement,
      ),
    );
    const got = attempt(() => mine(parseXml(text, { tags: 100, depth: 50 })));
    // It may be stricter, never read something else.
    if (got === "refused") continue;
    assert.deepEqual(got, expected, text);
    read++;
  }
  assert.ok(read > 1500, "Only " + read + " were read");
});

test("An Excel file holds text only, also after an equals sign", () => {
  const g = story();
  g.lines[1].text = "=1+1";
  g.lines[1].translations.el = '=HYPERLINK("http://x")';
  const files = unzipSync(write(g, "xlsx"));
  for (const [name, body] of Object.entries(files)) {
    const text = strFromU8(body);
    assert.doesNotThrow(() => parseXml(text, { tags: 1e5, depth: 20 }), name);
    assert.doesNotMatch(text, /<f>|<f /);
    assert.doesNotMatch(name, /vba|macro|external/i);
  }
  const sheet = parseXml(strFromU8(files["xl/worksheets/sheet1.xml"]), {
    tags: 1e5,
    depth: 20,
  });
  const cells = tags(sheet, "c");
  assert.ok(cells.every((c) => c.attributes.get("t") === "inlineStr"));
  // Format 49 is "Text": what somebody types later stays text too.
  const styles = strFromU8(files["xl/styles.xml"]);
  assert.equal(styles.match(/numFmtId="49"[^>]*quotePrefix="1"/g)?.length, 2);
});
test("Workbooks from other programs: shared texts, notes on reading, empty rows", () => {
  const g = story();
  const file = workbook(
    "<row/><row><c><v></v></c></row>" +
      '<row r="4"><c r="B4" t="s"><v>0</v></c><c r="D4" t="s"><v>1</v></c><c r="E4" t="s"><v>5</v></c></row>' +
      '<row r="9"><c r="B9" t="s"><v>2</v></c><c r="D9" t="s"><v>3</v></c><c r="E9" t="s"><v>6</v></c></row><row/>' +
      '<row><c r="B12" t="str"><v>no</v></c><c r="D12"><f>1+1</f><v>2</v></c></row>' +
      '<row><c r="B13" t="s"><v>4</v></c><c r="D13"><v>42</v></c></row>',
    {
      shared:
        "<si><t>ID</t></si><si><t>el</t></si><si><t>end</t></si>" +
        '<si><r><t xml:space="preserve">Γεια </t></r><r><rPr><b/></rPr><t>σου_x000D_\nΊων</t></r><rPh sb="0" eb="1"><t>no</t></rPh></si>' +
        '<si><t>pay</t></si><si><t>source</t></si><si><t xml:space="preserve"> Goodbye </t></si>',
    },
  );
  const plan = read(g, file);
  assert.deepEqual(
    [...plan.changes, ...plan.broken].map((c) => [c.id, c.after]),
    [
      ["end", "Γεια σου\nΊων"],
      ["pay", "42"],
    ],
  );
  assert.match(plan.notes.join(), /1 cell holds a formula/);
  assert.match(plan.notes.join(), /1 cell was turned into a number/);
});
test("A Dialogue CSV that came back as a workbook, UTF-16 or Windows text", () => {
  const g = story();
  g.lines[1].text = "- Goodbye";
  const cell = (text: string) => text.replace("&", "&amp;");
  const file = workbook(
    row("id", "source", "consequence", "el") +
      row("end", cell("'- Goodbye"), "", cell("'- Γεια")),
  );
  assert.deepEqual(
    read(g, file).changes.map((c) => [c.after, c.outdated]),
    [["- Γεια", false]],
  );
  const table =
    "sep=;\r\n\r\nid;source;el\r\n;;\r\nend;- Goodbye ;Γεια\r\n;;\r\n";
  const wide = new Uint8Array(Buffer.from("\ufeff" + table, "utf16le"));
  assert.equal(read(g, wide).changes[0].after, "Γεια");
  const greek = Uint8Array.from(table, (c) => {
    const at = c.charCodeAt(0);
    return at < 128 ? at : at - 0x370 + 0xc0 - 0x20;
  });
  const plan = read(g, greek);
  assert.equal(plan.changes[0].after, "Γεια");
  assert.match(plan.notes.join(), /read as Greek/);
  // Letters that the encoding does not have became question marks.
  const lost = read(g, strToU8("id,source,el\nend,- Goodbye,???? ???"));
  assert.match(lost.broken[0].problems!.join(), /Letters were lost/);
});

test("Fuzzy, unknown and unfinished entries of a PO file are counted", () => {
  const g = story();
  const po = `msgid ""\nmsgstr "Language: pt_BR\\n"\n
#, fuzzy, c-format
msgctxt "end"\nmsgid "Goodbye"\nmsgstr "Tchau"\n
msgctxt "no"\nmsgid "No"\nmsgstr "N\\303\\243o\\x21"\n
msgctxt "pay"\nmsgid "Here"\nmsgstr ""\n
msgid "loose"\nmsgstr "x"\n
msgctxt "gone"\nmsgid "a"\nmsgid_plural "b"\nmsgstr[0] "c"\nmsgstr[1] "d"`;
  const plan = read(g, strToU8(po));
  assert.deepEqual(plan.languages, ["pt-BR"]);
  assert.equal(plan.changes.length, 1);
  assert.match(
    plan.notes.join(),
    /not translated yet.*fuzzy.*no line ID.*plural/,
  );
  assert.throws(() => read(g, strToU8('msgid "a"\nmsgstr "b')), /Row 2/);
  assert.throws(() => read(g, strToU8('msgid "a"\nmsgstr "b" c')), /Row 2/);
});
test("An XLIFF file may be cut into segments, and copies of the source are no translation", () => {
  const g = story();
  const file = `<?xml version="1.0"?><xliff version="2.1" srcLang="en" trgLang="el"><file id="f">
<unit id="end"><segment><source>Good</source><target order="3">ίο</target></segment><ignorable><source> </source></ignorable><segment><source>bye</source><target order="1">Αντ</target></segment></unit>
<unit id="no"><segment state="initial"><source>No</source><target>No</target></segment></unit>
</file></xliff>`;
  const plan = read(g, strToU8(file));
  assert.deepEqual(
    plan.held.map((c) => [c.after, c.source]),
    [["Αντ ίο", "Good bye"]],
  );
  assert.match(plan.notes.join(), /1 text is not translated yet/);
});

const refuse = (bytes: Uint8Array | string, reason: RegExp, ms = 6000) =>
  within(ms, String(reason), () =>
    assert.throws(
      () => read(story(), typeof bytes === "string" ? strToU8(bytes) : bytes),
      reason,
    ),
  );
const el = '<xliff version="1.2"><file target-language="el">';
test("Files that define rules, grow or never end are refused in time", () => {
  refuse('<!DOCTYPE x [<!ENTITY a "b">]>' + el + "&a;</file></xliff>", /rules/);
  refuse(el + "&a;</file></xliff>", /damaged/);
  refuse(el + "<a>".repeat(300_000), /nested too deeply/);
  assert.throws(
    () => parseXml("<a>" + "<b/>".repeat(100), { tags: 100, depth: 9 }),
    /more parts/,
  );
  refuse(("<xliff " + 'a="').repeat(300_000), /damaged/);
  refuse(el + "</xliff></file>", /damaged/);
  refuse(strToU8(el + "\ud800</file></xliff>").subarray(0, 40), /damaged/);
  const sheet = "xl/worksheets/sheet1.xml";
  const bomb = workbook("", { extra: { [sheet]: " ".repeat(140_000_000) } });
  assert.ok(bomb.length < 200_000);
  refuse(bomb, /more data/);
  refuse(workbook("", { extra: { [sheet]: "<!DOCTYPE a><a/>" } }), /rules/);
  refuse(workbook("", { extra: { "xl/vbaProject.bin": "x" } }), /macros/);
  const head = row("id", "el");
  refuse(
    workbook(head + '<row><c r="ALL1"><v>1</v></c></row>'.repeat(20_000)),
    /more text/,
  );
  refuse(
    workbook(head + '<row><c t="s"><v>0</v></c></row>'.repeat(1000), {
      shared: "<si><t>" + "x".repeat(1_000_000) + "</t></si>",
    }),
    /more text/,
  );
  refuse(workbook(row("a", "b")), /column called id/);
  refuse(workbook("").subarray(0, 300), /damaged/);
  const broken = workbook(head);
  broken[60] ^= 255;
  refuse(broken, /damaged/);
  refuse("id,el\n" + ",".repeat(5_000_001), /5 million cells/);
  const many = Array.from({ length: 300 }, (_, i) => "aa-" + (1000 + i));
  refuse("id," + many + "\n", /200 languages/);
  refuse("id,el\n" + '"', /unclosed quote/);
  refuse(Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0), /old or protected/);
  refuse(new Uint8Array(33 * 1024 * 1024), /under 32 MiB/);
  refuse("", /no text/i);
  refuse("<html><body>Sign in</body></html>", /id column/);
  refuse(zipSync({ "a.txt": strToU8("x") }), /not an Excel workbook/);
  // Rules without end cost no more than other text.
  const rules = 'id,el\nend,"' + "{a,plural,other{x}}".repeat(100_000) + '"';
  within(6000, "plural rules", () => void read(story(), strToU8(rules)));
});

test("The CSV carries speaker names, and older files without them still work", () => {
  const g = story();
  const csv = dialogueCsv(g).replace(
    /("speaker:Ivo".*),""$/m,
    (_all, start: string) => start + ',"Ίων"',
  );
  assert.equal(applyTranslations(g, read(g, strToU8(csv))), 1);
  assert.equal(g.speakers?.[0].translations.el, "Ίων");
  assert.equal(read(g, strToU8(dialogueCsv(g))).changes.length, 0);
});

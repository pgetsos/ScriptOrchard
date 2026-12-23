import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";
import {
  applies,
  builtIn,
  chosenIn,
  defaultOptions,
  exportUrl,
  formats,
  fonts,
  headings,
  marks,
  pageSizes,
  papersOf,
  partsOf,
  readOptions,
  sameOptions,
  savedOptions,
  spacings,
  styles,
  type BookPreview,
  type ExportOptions,
  type Format,
  type PagePreview,
} from "../shared/exports.ts";
import { newAct, newChapter, newScene, type Project } from "../shared/model.ts";
import { schema } from "../shared/schema.ts";
import { ExportError, exporter } from "../server/export/worker.ts";
import { edition, manuscriptOf } from "../server/export/edition.ts";
import { wordsIn } from "../server/export/language.ts";
import { make } from "../server/publish.ts";
import { checkEpub, noJava } from "./check-epub.ts";
import { gallery, idOf, illustrated, pictures } from "./illustrated.ts";
import { startApp } from "./inProcess.ts";
import { longBook, written } from "./manuscripts.ts";
import { random } from "./random.ts";
import { readPdf } from "./read-pdf.ts";

const app = await startApp();
after(() => app.stop());
const owner = await app.login();
const store = (p: Project) =>
  app.store.save(app.store.latest(), p, "Autosave")!;
const bytes = async (r: Response) => Buffer.from(await r.arrayBuffer());

/** Two acts, and a text for every page around the story. */
function finished(): Project {
  const p = illustrated();
  p.title = "The lantern house";
  p.publishing = {
    contact: "Mara O’Neill\n1 Harbour Road",
    copyright: "© 2026 Mara O’Neill",
    dedication: "For Ann,\nwho waited",
    epigraph: "The sea is only a road.\n— Old saying",
    acknowledgements: "Thank you to the harbour office.\n\nThank you, Ann.",
    about: "Mara O’Neill lives by the sea.",
    alsoBy: "The first tide\nSalt and glass",
    isbn: "978-3-16-148410-0",
  };
  p.acts[0].title = "Night";
  p.acts[0].chapters[0].scenes.push({
    ...newScene(),
    title: "Later",
    body: "The rain *stopped*.",
  });
  p.acts.push({
    ...newAct(),
    title: "Day",
    chapters: [
      {
        ...newChapter(),
        scenes: [{ ...newScene(), body: "INT. HOUSE - DAY\n\nANN\nHello." }],
      },
    ],
  });
  // The ids are part of some files.
  let n = 0;
  for (const act of p.acts) {
    act.id = "act-" + n++;
    for (const chapter of act.chapters) {
      chapter.id = "chapter-" + n++;
      for (const scene of chapter.scenes) scene.id = "scene-" + n++;
    }
  }
  return p;
}
const file = (p: Project, options: ExportOptions) =>
  make(p, options, {
    pictures: gallery(),
    cover: { data: pictures.jpeg },
    id: "00000000-0000-4000-8000-000000000000",
    date: new Date("2026-01-02T03:04:05Z"),
  });
const paragraphs = (xml: string) =>
  [...xml.matchAll(/<w:p>([^]*?)<\/w:p>/g)].map(
    ([p]) =>
      (/<w:pStyle w:val="([^"]*)"/.exec(p)?.[1] ?? "") +
      ": " +
      p
        .replace(/<w:footnoteReference [^>]*>/g, "[note]")
        .replace(/<w:drawing>[^]*?<\/w:drawing>/g, "[picture]")
        .replace(/<[^>]*>/g, ""),
  );
/** What a file says, as text that is easy to compare. */
function outline(data: Uint8Array, format: Format) {
  if (format === "markdown") return Buffer.from(data).toString();
  if (format === "pdf" || format === "screenplay")
    return readPdf(Buffer.from(data))
      .pages.map(({ lines }, i) => `--- ${i + 1}\n${lines.join("\n")}\n`)
      .join("");
  const files = unzipSync(data);
  const text = (name: string) => strFromU8(files[name]);
  if (format === "word")
    return [
      ...paragraphs(text("word/document.xml")),
      ...paragraphs(text("word/footnotes.xml")),
    ].join("\n");
  return Object.keys(files)
    .filter((name) => /\.(?:xhtml|opf|css)$/.test(name))
    .map((name) => `--- ${name}\n${text(name)}\n`)
    .join("");
}
/** Compares with a stored file. UPDATE_GOLDEN=1 stores what is made now. */
function golden(name: string, text: string) {
  const folder = new URL("golden/", import.meta.url),
    path = new URL(name + ".txt", folder);
  if (process.env.UPDATE_GOLDEN) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(path, text);
  }
  assert.equal(text, readFileSync(path, "utf8"));
}

for (const { id, options } of builtIn)
  test(`the preset "${id}" makes the file it promises`, async () => {
    const { data } = await file(finished(), options);
    golden("export-" + id, outline(data, options.format));
  });
test("Markdown has the same story", async () => {
  const { data } = await file(finished(), defaultOptions("markdown"));
  golden("export-markdown", outline(data, "markdown"));
});
test(
  "EPUBCheck accepts the presets and every choice",
  { skip: noJava },
  async () => {
    const epub = builtIn.filter(({ options }) => options.format === "epub");
    assert.ok(epub.length);
    const every: Partial<ExportOptions>[] = [
      ...epub.map(({ options }) => options),
      { halfTitle: true, heading: "numbered", mark: "stars", titles: true },
      { heading: "left", mark: "space", contents: false, cover: false },
      {
        heading: "capitals",
        mark: "line",
        titlePage: false,
        copyright: false,
        dedication: false,
        epigraph: false,
        acknowledgements: false,
        about: false,
        alsoBy: false,
      },
    ];
    const reports = await Promise.all(
      every.map(async (chosen) => {
        const options = { ...defaultOptions("epub"), ...chosen };
        return checkEpub((await file(finished(), options)).data);
      }),
    );
    assert.deepEqual(
      reports,
      every.map(() => ""),
    );
  },
);

const lists = {
  page: pageSizes,
  style: styles,
  font: fonts,
  spacing: spacings,
  heading: headings,
  mark: marks,
};
/** Options with any value that the export page can choose. */
function anyOptions({ pick, chance }: ReturnType<typeof random>) {
  const format = pick(Object.keys(formats) as Format[]);
  const options: Record<string, unknown> = { ...defaultOptions(format) };
  for (const [name, value] of Object.entries(options))
    if (typeof value === "boolean") options[name] = chance(0.5);
  for (const [name, list] of Object.entries(lists))
    options[name] = pick(Object.keys(list));
  options.page = pick(papersOf(format) as readonly string[]);
  return options as ExportOptions;
}

test("every choice survives an address, a request and a preset", () => {
  const r = random(3);
  for (let i = 0; i < 300; i++) {
    const options = anyOptions(r),
      { format } = options;
    const query = new URL(exportUrl("b", options), "http://x").searchParams;
    assert.deepEqual(readOptions(format, Object.fromEntries(query)), options);
    assert.deepEqual(readOptions(format, { ...options }), options);
    assert.deepEqual(savedOptions(structuredClone(options)), options);
    assert.ok(sameOptions(options, { ...options }));
  }
  // What doesn't change the file makes no difference.
  const epub = defaultOptions("epub");
  assert.ok(sameOptions(epub, { ...epub, page: "a5", comments: true }));
  assert.ok(!sameOptions(epub, { ...epub, titles: true }));
  assert.ok(!sameOptions(epub, defaultOptions("pdf")));
});

test("values that don't exist are refused, and forgiven in presets", () => {
  for (const [name, value] of [
    ["font", "Comic Sans"],
    ["font", "constructor"],
    ["mark", ["hash"]],
    ["heading", null],
    ["cover", "yes"],
    ["cover", 1],
    ["halfTitle", ["1", "0"]],
    ["page", { toString: () => "a5" }],
  ] as const) {
    assert.equal(readOptions("pdf", { [name]: value }), name);
    assert.deepEqual(
      savedOptions({ format: "pdf", [name]: value }),
      defaultOptions("pdf"),
    );
  }
  assert.deepEqual(savedOptions({ format: "scroll" }), defaultOptions("epub"));
  assert.deepEqual(savedOptions({}), defaultOptions("epub"));
  // Half of each line would stand outside this page.
  const small = readOptions("screenplay", { page: "pocket" });
  assert.deepEqual(small, defaultOptions("screenplay"));
});

test("a list of parts names the scenes that were chosen", () => {
  const { below, chance } = random(5);
  for (let round = 0; round < 200; round++) {
    let n = 0;
    const acts = Array.from({ length: 1 + below(4) }, () => ({
      id: "a" + n++,
      chapters: Array.from({ length: below(5) }, () => ({
        id: "c" + n++,
        scenes: Array.from({ length: below(5) }, () => ({ id: "s" + n++ })),
      })),
    }));
    const all = acts.flatMap((act) =>
      act.chapters.flatMap((c) => (c.scenes.length ? c.scenes : [c])),
    );
    const often = below(5) / 4;
    const chosen = new Set(all.filter(() => chance(often)).map(({ id }) => id));
    const parts = partsOf(acts, chosen);
    if (!parts) assert.equal(chosen.size, all.length);
    else assert.deepEqual(chosenIn(acts, parts), chosen);
  }
});

/** 20 acts of 10 chapters with 10 scenes. */
function manyScenes() {
  const p = written("Many", "");
  let n = 0;
  p.acts = Array.from({ length: 20 }, () => ({
    ...newAct(),
    title: "",
    chapters: Array.from({ length: 10 }, () => ({
      ...newChapter(),
      scenes: Array.from({ length: 10 }, () => ({
        ...newScene(),
        body: `Scene number ${++n}.`,
      })),
    })),
  }));
  return p;
}
const ask = (body: unknown, cookie = owner, path = "/api/export") =>
  app.call(path, cookie, body);

test("chosen scenes keep the numbers of their chapters", async () => {
  const p = manyScenes();
  store(p);
  const [, second] = p.acts;
  const wanted = [
    p.acts[0].chapters[2].scenes[4].id,
    second.id,
    p.acts[19].chapters[9].id,
    "an-old-scene",
  ];
  const r = await ask({ format: "markdown", parts: wanted });
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-disposition")!, /Many\.md/);
  assert.equal(r.headers.get("cache-control"), "no-store");
  const text = await r.text();
  assert.deepEqual(
    text.match(/^### .*/gm),
    [3, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 200].map(
      (n) => "### Chapter " + n,
    ),
  );
  assert.deepEqual(text.match(/^## .*/gm), [
    "## Act 1",
    "## Act 2",
    "## Act 20",
  ]);
  assert.equal(text.match(/Scene number/g)!.length, 1 + 100 + 10);
  assert.ok(text.includes("Scene number 25."));
  // Every other scene, one by one.
  const half = p.acts.flatMap((act) =>
    act.chapters.flatMap((c) =>
      c.scenes.filter((_, i) => i % 2).map(({ id }) => id),
    ),
  );
  for (const format of ["epub", "pdf", "word"]) {
    const r = await ask({ format, parts: half });
    assert.equal(r.status, 200, format);
    assert.ok((await bytes(r)).length > 5000);
  }
});

test("a request that makes no sense is refused with a reason", async () => {
  store(written("Tides", "<p>One</p>"));
  for (const [body, status, error] of [
    [{}, 400, 'Unknown value for "format".'],
    [[], 400, 'Unknown value for "format".'],
    [{ format: "toString" }, 400, 'Unknown value for "format".'],
    [{ format: "pdf", font: "x" }, 400, 'Unknown value for "font".'],
    [{ format: "pdf", parts: "all" }, 400, 'Unknown value for "parts".'],
    [{ format: "pdf", parts: [1] }, 400, 'Unknown value for "parts".'],
    [
      { format: "pdf", parts: Array(20_001).fill("x") },
      400,
      'Unknown value for "parts".',
    ],
    [
      { format: "pdf", parts: [] },
      400,
      "Choose at least one chapter or scene.",
    ],
    [
      { format: "pdf", parts: ["gone"] },
      400,
      "Choose at least one chapter or scene.",
    ],
  ] as const) {
    const r = await ask(body);
    assert.equal(r.status, status, JSON.stringify(body).slice(0, 80));
    assert.equal((await r.json()).error, error);
  }
  const word = await ask({ format: "word" }, owner, "/api/export/preview");
  assert.equal(word.status, 400);
  assert.equal((await app.call("/api/export", "", {})).status, 401);
});

test("readers can export what they may read, and change nothing", async () => {
  const p = finished();
  const [scene] = p.acts[0].chapters[0].scenes;
  scene.comments = [
    {
      id: "c",
      quote: "lantern",
      body: "Secret",
      author: "Ann",
      from: 6,
      resolved: false,
    },
  ];
  p.publishing!.presets = [
    { id: "p", name: "Secret preset", options: { format: "pdf" } },
  ];
  store(p);
  const viewer = await app.person("second-reader", "viewer");
  const all = async (cookie: string) => {
    const r = await ask(
      { format: "word", style: "manuscript", comments: true },
      cookie,
    );
    assert.equal(r.status, 200);
    return Object.values(unzipSync(await bytes(r)))
      .map((x) => strFromU8(x))
      .join();
  };
  const mine = await all(owner),
    theirs = await all(viewer);
  assert.ok(mine.includes("Secret") && mine.includes("1 Harbour Road"));
  assert.ok(!theirs.includes("Secret") && !theirs.includes("1 Harbour Road"));
  const preview = async (cookie: string) => {
    const body = { format: "pdf", style: "manuscript" };
    const r = await ask(body, cookie, "/api/export/preview");
    assert.equal(r.status, 200);
    return ((await r.json()) as PagePreview).sheets[0].svg.length;
  };
  // The address of the writer takes more letters than the name alone.
  assert.ok((await preview(owner)) > (await preview(viewer)));
  // Every other request with a body is still refused.
  assert.equal((await ask({}, viewer, "/api/media")).status, 403);
  assert.equal((await app.call("/api/project", viewer, {}, "PUT")).status, 403);
  // These don't exist, for nobody.
  for (const path of ["/api/project", "/api/export/other"])
    assert.equal((await ask({}, viewer, path)).status, 404, path);
});

test("a preview shows the pages of the real file", async () => {
  const p = finished();
  p.publishing!.cover = "media:" + idOf("jpeg");
  const add = app.store.db.prepare(
    "INSERT OR REPLACE INTO media VALUES('main',?,?,?,?)",
  );
  for (const [id, data] of gallery()) add.run(id, id, "image/png", data);
  store(p);
  const look = async (body: object) => {
    const r = await ask(body, owner, "/api/export/preview");
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type")!, /^application\/json/);
    return r.json();
  };
  const make = async (body: object) => bytes(await ask(body));
  for (const chosen of [
    { format: "pdf", page: "trade", mirror: true, halfTitle: true },
    { format: "pdf", style: "manuscript", font: "mono" },
    { format: "screenplay" },
  ]) {
    const shown: PagePreview = await look(chosen);
    const { pages } = readPdf(await make(chosen));
    assert.equal(shown.pages, pages.length);
    assert.equal(shown.sheets.length, Math.min(20, pages.length));
    assert.equal(shown.width, pages[0].width);
    for (const [i, { svg }] of shown.sheets.entries()) {
      // As many letters as the page has, apart from its spaces.
      const letters = pages[i].words
        .map((word) => word.text)
        .join("")
        .replace(/[\s\u2060]/g, "");
      const drawn = svg.match(/<use /g)?.length ?? 0;
      assert.ok(Math.abs(drawn - letters.length) <= letters.length * 0.05);
      assert.ok(!/<script|<image|href="(?!#)| on\w+=/.test(svg));
    }
    if (chosen.mirror)
      assert.deepEqual(
        shown.sheets.flatMap((s) => s.pictures.map((x) => x.id)).slice(0, 2),
        ["cover", "picture-jpeg"],
      );
  }
  const book: BookPreview = await look({ format: "epub" });
  const files = unzipSync(await make({ format: "epub" }));
  assert.equal(book.css, strFromU8(files["style.css"]));
  assert.deepEqual(
    book.documents.map(({ id }) => id),
    [
      "cover",
      "title",
      "copyright",
      "dedication",
      "epigraph",
      "nav",
      "a1",
      "c1",
      "c2",
      "a2",
      "c3",
      "acknowledgements",
      "about",
      "alsoBy",
    ],
  );
  assert.equal(book.count, book.documents.length);
  for (const { id, body } of book.documents)
    assert.ok(strFromU8(files[id + ".xhtml"]).includes(body), id);
});

test("previews wait until the files people asked for are made", async () => {
  const make = exporter({ most: 3 });
  const p = written("Tides", "<p>Text</p>");
  const order: string[] = [];
  const add = (key: string, preview: boolean) =>
    make
      .make(
        key,
        () => {
          order.push(key);
          const options = defaultOptions("epub");
          const manuscript = manuscriptOf(p, options);
          return { manuscript, options, extra: {}, preview };
        },
        undefined,
        preview,
      )
      .then(
        ({ data }) => data.byteLength,
        (error) => error,
      );
  const all = [
    add("running", false),
    add("preview 1", true),
    add("preview 2", true),
    add("file 1", false),
    // There is no room left. One preview gives up its place.
    add("file 2", false),
    // And another one can't have it.
    add("preview 3", true),
  ];
  const results = await Promise.all(all);
  assert.deepEqual(order, ["running", "file 1", "file 2", "preview 1"]);
  assert.ok(results[2] instanceof ExportError && results[2].busy);
  assert.ok(results[5] instanceof ExportError && results[5].busy);
  assert.ok([0, 1, 3, 4].every((i) => typeof results[i] === "number"));
  await make.close();
});

test("pages around the story appear only when they are wanted", async () => {
  const p = finished();
  const none = {
    halfTitle: false,
    titlePage: false,
    copyright: false,
    dedication: false,
    epigraph: false,
    contents: false,
    acknowledgements: false,
    about: false,
    alsoBy: false,
    cover: false,
  };
  const says = {
    copyright: "© 2026 Mara",
    dedication: "who waited",
    epigraph: "Old saying",
    acknowledgements: "harbour office",
    about: "lives by the sea",
    alsoBy: "Salt and glass",
  };
  for (const format of ["epub", "pdf", "word"] as const) {
    const text = async (chosen: Partial<ExportOptions>) => {
      const options = { ...defaultOptions(format), ...none, ...chosen };
      const { data } = await file(p, options);
      return outline(data, format).replace(/--- package[^]*/, "");
    };
    const bare = await text({});
    assert.ok(bare.includes("The rain"));
    for (const words of Object.values(says))
      assert.ok(!bare.includes(words), `${format}: ${words}`);
    for (const [name, words] of Object.entries(says)) {
      assert.ok(applies(name as "about", { format, style: "book" }));
      const one = await text({ [name]: true });
      for (const other of Object.values(says))
        assert.equal(one.includes(other), other === words, format + name);
    }
  }
  // Agents get none of them.
  for (const format of ["pdf", "word"] as const) {
    const options = { ...defaultOptions(format), style: "manuscript" } as const;
    const text = outline((await file(p, options)).data, format);
    for (const words of Object.values(says)) assert.ok(!text.includes(words));
    assert.match(text, /1 Harbour Road/);
  }
});

test("headings and scene breaks look the way they were chosen", async () => {
  const p = finished();
  const text = async (format: Format, chosen: Partial<ExportOptions>) =>
    outline(
      (await file(p, { ...defaultOptions(format), ...chosen })).data,
      format,
    );
  for (const format of ["epub", "pdf", "word"] as const) {
    const numbered = await text(format, { heading: "numbered" });
    assert.match(numbered, /Chapter 1[^]{0,40}Light/);
    // The last one has no name, so its number is not said twice.
    assert.doesNotMatch(numbered, /Chapter 3[^]{0,40}Chapter 3/);
    assert.match(await text(format, { mark: "stars" }), /\* \* \*/);
    assert.match(
      await text(format, { mark: "hash" }),
      /(?:^|[\s>])#(?:$|[\s<])/m,
    );
    for (const mark of ["line", "space"] as const)
      assert.doesNotMatch(
        (await text(format, { mark })).replace(/^--- style.css[^]*?---/m, ""),
        /⁂|\* \* \*/,
      );
  }
  assert.match(await text("pdf", { heading: "capitals" }), /^LIGHT$/m);
  assert.match(await text("epub", { heading: "capitals" }), /uppercase/);
  assert.match(await text("epub", { heading: "left" }), /text-align: left; f/);
});

test("an empty space between scenes shows a sign where pages end", async () => {
  const { below } = random(9);
  const p = written("Tides", "<p>Text</p>");
  p.acts[0].chapters[0].scenes = Array.from({ length: 80 }, () => ({
    ...newScene(),
    body: "word ".repeat(20 + below(200)),
  }));
  const { data } = await make(p, {
    ...defaultOptions("pdf"),
    page: "pocket",
    mark: "space",
  });
  const { pages } = readPdf(Buffer.from(data));
  let signs = 0;
  for (const { lines } of pages.slice(1))
    for (const [i, line] of lines.entries())
      if (line === "* * *") {
        signs++;
        // Below the header, or above the number of the page.
        assert.ok(i <= 1 || i >= lines.length - 2, lines.join("\n"));
      }
  assert.ok(signs > 0);
});

test("a bound book has its parts on right pages and wide inner margins", async () => {
  const p = finished();
  const options = {
    ...defaultOptions("pdf"),
    page: "trade",
    mirror: true,
    halfTitle: true,
  } as const;
  const { data } = await file(p, options);
  const { pages } = readPdf(Buffer.from(data));
  const find = (text: string) =>
    pages.findIndex((page) => page.lines[0] === text);
  // The cover and the page behind it count for nothing.
  for (const opening of ["The lantern house", "Contents", "Night", "Day"])
    assert.equal(find(opening) % 2, 0, opening);
  const left = (i: number) => Math.min(...pages[i].words.map(({ x }) => x));
  const chapter = find("Light");
  assert.ok(Math.abs(left(chapter) - left(chapter + 1)) > 10);
  assert.equal(left(chapter) > left(chapter + 1), chapter % 2 === 0);
});

test("every language names the pages after the story", () => {
  for (const language of "en de el es fr it nl pt pl ru uk ar he zh ja ko".split(
    " ",
  )) {
    const words = wordsIn(language);
    const names = [
      words.contents,
      words.acknowledgements,
      words.about,
      words.alsoBy("Ann"),
    ];
    assert.equal(new Set(names).size, 4, language);
    assert.ok(names.every((name) => name.trim() && !name.includes("#")));
  }
  assert.equal(wordsIn("en").alsoBy("Ann"), "Also by Ann");
  assert.equal(wordsIn("en").alsoBy(""), "Other books");
});

test("presets are stored with the project, whatever they say", () => {
  const p = finished();
  p.publishing!.presets = [
    { id: "a", name: "Print", options: { ...defaultOptions("pdf") } },
    // From a later version.
    { id: "b", name: "Scroll", options: { format: "scroll", turns: 3 } },
  ];
  assert.deepEqual(schema.parse(p).publishing, p.publishing);
  assert.deepEqual(
    savedOptions(p.publishing!.presets[0].options),
    defaultOptions("pdf"),
  );
  // Files hold nothing of them.
  const { publishing } = manuscriptOf(p, defaultOptions("pdf"));
  assert.equal(publishing?.presets, undefined);
  const many = Array.from({ length: 51 }, (_, i) => ({
    id: "p" + i,
    name: "",
    options: {},
  }));
  assert.throws(() => schema.parse({ ...p, publishing: { presets: many } }));
});

test("a story whose other chapters are left out is not a single one", () => {
  const p = longBook(200, 2);
  p.acts[0].chapters[1].title = "";
  const options = { ...defaultOptions("word"), style: "manuscript" } as const;
  const chosen = chosenIn(p.acts, [p.acts[0].chapters[1].id]);
  const e = edition(manuscriptOf(p, options, chosen), options);
  assert.equal(e.partial, true);
  assert.deepEqual(
    e.acts.flatMap((act) => act.chapters.map(({ name }) => name)),
    ["Chapter 2"],
  );
});

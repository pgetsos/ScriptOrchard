import { test, after } from "node:test";
import assert from "node:assert/strict";
import { addressAt, review, suggest } from "../server/proof.ts";
import { ProofError, proofreader } from "../server/proof-worker.ts";
import { restDictionaries, spellerFor } from "../server/spelling.ts";
import { languages, proofLimit } from "../shared/languages.ts";

const every = languages.map((l) => l.code);
const fill = (part: string) =>
  part.repeat(Math.ceil(proofLimit / part.length)).slice(0, proofLimit);
/** The same mixture each time, so a failure can be repeated. */
function mix(parts: string) {
  const list = [...parts];
  let seed = 7,
    text = "";
  while (text.length < proofLimit) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    text += list[(seed >> 8) % list.length];
  }
  return text.slice(0, proofLimit);
}
const hostile: Record<string, string> = {
  "at signs": fill("@"),
  stops: fill("."),
  hyphens: fill("-"),
  letters: fill("a"),
  "Greek letters": fill("α"),
  "letters and stops": fill("A."),
  "letters and at signs": fill("a@"),
  "addresses without an end": fill("www."),
  quotes: fill("\"“”'’"),
  apostrophes: fill("a'"),
  spaces: "a" + fill(" "),
  lines: fill(" \n"),
  accents: "a" + fill("\u0301"),
  pictures: fill("😀"),
  "broken pictures": fill("\ud83d"),
  Chinese: fill("你好世界今天我们去"),
  "Chinese sentences": fill("你好,世界。"),
  Thai: fill("สวัสดีชาวโลก"),
  "one-letter words": fill("a "),
  "verb slips": fill("they was "),
  "Greek questions": fill("Που "),
  "Greek articles": fill("τη "),
  "short sentences": fill("ab. cd "),
  mixture: mix("aA. \n@-'’“\"αΑ你あ,;?!สe\u0301😀"),
  "random words": mix("etaoinsrhl  "),
  "random Greek words": mix("αειοστρνκπ  "),
};

test("no text keeps proofreading busy for long", () => {
  // Processor time, so other programs do not matter. The limit is far above
  // what any of these takes, and far below what one careless pattern would.
  const limit = 12_000;
  for (const code of every) suggest("zzxq", code);
  for (const chosen of [[], every])
    for (const [name, text] of Object.entries(hostile)) {
      const start = process.cpuUsage();
      review(text, ["Mara Vale"], chosen);
      const { user, system } = process.cpuUsage(start);
      const ms = (user + system) / 1000;
      assert.ok(ms < limit, name + " took " + Math.round(ms) + " ms");
    }
});

test("suggestions for long and meaningless words stop in time", () => {
  for (const code of every)
    for (const word of [
      "xqzvbkw",
      "Donaudampfschifahrtskapitn",
      "verantwoordelijkheidsgevol",
      "a".repeat(60),
      "a'".repeat(30),
      "ξψζβκτρλμνφχ",
      "你好世界",
      "'",
      "",
      " ",
    ]) {
      const start = process.cpuUsage();
      suggest(word, code);
      const { user, system } = process.cpuUsage(start);
      const ms = (user + system) / 1000;
      assert.ok(ms < 6000, code + " " + word + " took " + Math.round(ms));
    }
});

test("web and email addresses are found as before", () => {
  const before =
    /(?:https?:\/\/|www\.)\S+|\S+@\S+\.\S+|[\w-]+\.(?:com|org|net|io)\b\S*/i;
  const parts = "a|b-|_|.|@|www.|http://|https:/|.com|.org|.io|é|κ|“|,".split(
    "|",
  );
  let seed = 3;
  const next = (n: number) =>
    ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) % n;
  for (let i = 0; i < 20000; i++) {
    let text = "";
    for (let n = next(9) + 1; n; n--) text += parts[next(parts.length)];
    assert.equal(addressAt(text), before.exec(text)?.index ?? -1, text);
  }
});

test("text without a dictionary for its script is left alone, and said so", () => {
  for (const text of [
    "你好,我今天去了商店。",
    "今日は海へ行きました。とても楽しかった 。",
    "วันนี้ฉันไปตลาด ฉันไปไปมามา",
    "Привет , как дела? дом. вот вот.",
    "شلونك , اليوم",
  ]) {
    const alone = review(text, []);
    assert.deepEqual(alone.findings, [], text);
    assert.equal(alone.foreign, true, text);
    assert.deepEqual(alone.languages, [], text);
    const mixed = review("She saw teh boat and she left.\n" + text, []);
    assert.deepEqual(
      mixed.findings.map((x) => x.word),
      ["teh"],
    );
    assert.deepEqual(mixed.languages, ["en"]);
    assert.equal(mixed.foreign, true);
  }
  // A word or two in another script does not make a scene foreign.
  const name = review(
    "She met 王小明 at teh harbour and they walked home.",
    [],
  );
  assert.equal(name.foreign, false);
  assert.deepEqual(
    name.findings.map((x) => x.word),
    ["teh"],
  );
  assert.deepEqual(review("你好", [], ["en"]).languages, ["en"]);
});

test("dictionaries that nobody uses are dropped", () => {
  assert.equal(spellerFor("it").known("pescatore"), true);
  assert.equal(spellerFor("en").known("harbour"), true);
  const now = Date.now();
  assert.ok(restDictionaries(1000, now).includes("it"));
  spellerFor("en").known("harbour");
  assert.deepEqual(restDictionaries(1000, now + 2000), ["en"]);
  // They come back when someone needs them.
  assert.equal(spellerFor("it").known("pescatore"), true);
  assert.equal(suggest("lighthosue")[0], "lighthouse");
});

const open: ReturnType<typeof proofreader>[] = [];
const make = (options?: Parameters<typeof proofreader>[0]) => {
  const made = proofreader(options);
  open.push(made);
  return made;
};
after(() => Promise.all(open.map((x) => x.close())));

test("checks run away from other requests and answer everyone", async () => {
  const proofs = make({ idle: 300 });
  assert.equal(proofs.awake, false);
  let ticks = 0;
  const timer = setInterval(() => ticks++, 5);
  const [scene, words, greek] = await Promise.all([
    proofs.review([hostile.mixture, [], every], "mara"),
    proofs.suggest(["lighthosue", "en"], "leo"),
    proofs.review(["Η θαλασα ηταν ήρεμη.", []], "leo"),
  ]);
  clearInterval(timer);
  assert.ok(scene.findings.length);
  assert.equal(words[0], "lighthouse");
  assert.deepEqual(
    greek.findings.map((x) => x.word),
    ["θαλασα", "ηταν"],
  );
  assert.ok(ticks > 3, "the server went on with its work");
  // The dictionaries are freed once nobody is writing.
  for (let i = 0; i < 200 && proofs.awake; i++)
    await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(proofs.awake, false);
  assert.equal((await proofs.suggest(["teh"]))[0], "the");
});

test("a check that takes too long ends with a message, and the next one runs", async () => {
  const proofs = make({ timeout: 1 });
  const slow = proofs.review([hostile.mixture, [], every], "mara");
  await assert.rejects(slow, (error: Error) => {
    assert.ok(error instanceof ProofError);
    assert.match(error.message, /took too long/);
    return true;
  });
  const patient = make();
  assert.equal((await patient.suggest(["teh"]))[0], "the");
});

test("one account cannot fill the queue, and an abandoned check leaves it", async () => {
  const proofs = make({ each: 2 });
  const asked = Array.from({ length: 5 }, () =>
    proofs.suggest(["harbur"], "mara").then(
      () => "done",
      (error: Error) => error.message,
    ),
  );
  const other = proofs.suggest(["harbur"], "leo");
  const ctl = new AbortController();
  const left = proofs.suggest(["teh"], "leo", ctl.signal);
  ctl.abort();
  await assert.rejects(left, ProofError);
  assert.ok((await other).includes("harbour"));
  const answers = await Promise.all(asked);
  assert.equal(answers.filter((x) => x === "done").length, 3);
  assert.equal(answers.filter((x) => /busy/.test(x)).length, 2);
});

test("a check that arrives while the server stops starts nothing", async () => {
  const proofs = make();
  const first = proofs.review([hostile.mixture, [], every], "mara");
  const refused = assert.rejects(first, ProofError);
  await proofs.close();
  await refused;
  await assert.rejects(proofs.suggest(["teh"], "mara"), ProofError);
  assert.equal(proofs.awake, false);
});

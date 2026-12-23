import { test } from "node:test";
import assert from "node:assert/strict";
import { proof, review, suggest } from "../server/proof.ts";
import {
  languagesOf,
  proofLanguage,
  readLanguages,
} from "../shared/languages.ts";
import { changeWords, readWords } from "../shared/dictionary.ts";
import { blank } from "../shared/model.ts";
import { schema } from "../shared/schema.ts";
import { reconcile } from "../shared/merge.ts";

const words = (text: string, names: string[] = []) =>
  proof(text, names).map((x) => x.word);

test("proofreading leaves ordinary fiction alone", () => {
  for (const text of [
    // Typographic apostrophes, possessives and quotes.
    "Mara didn’t know. “Really?” she asked. It wasn’t Mara’s boat.",
    // British and American spelling.
    "The grey harbour realised its colour. The gray harbor realized its color.",
    "He travelled to the theatre in woollen pyjamas, defenceless and sombre.",
    "She had had enough. No, no, she knew that that was so.",
    "Wait... and then it stopped. Mr. and Mrs. Hale left . . . slowly.",
    "A European ship, an hour late, a one-off, a useful unicorn, an NPC, an X.",
    "Vitamin A is good. He and she are friends. As if it were you.",
    "What I gave you was good. The café was naïve.",
    "“Get ’em, nothin’ to it,” he said. Nooo! Hmm. Shh.",
    "See www.example.com or write to mara@example.com.",
    "Ο Πέτρος γράφει ένα βιβλίο. Привет.",
  ])
    assert.deepEqual(proof(text, ["Mara", "Hale"]), [], text);
  // The end of one paragraph and the start of the next are not a repeat.
  assert.deepEqual(words("The end\nEnd of it."), []);
});

test("proofreading finds slips, says where they are and offers the fix", () => {
  const text =
    "Teh dog saw teh rain , and and slept. He could of left. the boat sank. " +
    "An cat ate a apple. “I’m tired.” she said. Its been long.";
  const found = proof(text, []);
  for (const x of found) assert.equal(text.substr(x.at, x.word.length), x.word);
  assert.deepEqual(
    found.map((x) => [x.word, x.fixes?.[0]]),
    [
      ["Teh", undefined],
      ["teh", undefined],
      ["rain ,", "rain,"],
      ["and and", "and"],
      ["could of", "could have"],
      ["the", "The"],
      ["An cat", "A cat"],
      ["a apple", "an apple"],
      [".” she said", ",” she said"],
      ["Its", "It’s"],
    ],
  );
  for (const [slip, fix] of [
    ["teh", "the"],
    ["Teh", "The"],
    ["alot", "a lot"],
    ["wich", "which"],
    ["thier", "their"],
    ["lighthosue", "lighthouse"],
    ["didnt", "didn't"],
  ])
    assert.equal(suggest(slip)[0], fix);
  assert.ok(suggest("harbur").includes("harbour"));
  for (const slip of ["fourty", "untill", "feelling", "aftre", "recieve"])
    assert.deepEqual(words(slip), [slip]);
});

test("invented names are told apart, and dictionaries accept them", () => {
  const text =
    "Frandalor’s son met Frandalor. Then FRANDALOR and quombly left.";
  assert.deepEqual(
    proof(text, []).map((x) => x.kind),
    ["name", "name", "spelling", "spelling"],
  );
  assert.deepEqual(words(text, ["Frandalor the Grey", "quombly"]), []);
});

test("dictionaries accept pasted lists and changes from two writers", () => {
  assert.deepEqual(readWords("Mara’s, quombly;\n “Ael-Thar” 12 --"), [
    "Mara",
    "quombly",
    "Ael-Thar",
  ]);
  const list = changeWords([], { add: ["quombly", "Mara", "mara"] });
  assert.deepEqual(list, ["mara", "quombly"]);
  assert.deepEqual(changeWords(list, { remove: ["Mara"] }), ["quombly"]);

  const base = { ...blank(), dictionary: ["alder", "brine"] };
  const mine = { ...structuredClone(base), dictionary: ["alder", "cinder"] };
  const theirs = {
    ...structuredClone(base),
    dictionary: ["alder", "brine", "drift"],
  };
  const merged = reconcile(base, mine, theirs);
  assert.deepEqual(merged.dictionary, ["alder", "cinder", "drift"]);
  assert.deepEqual(schema.parse(merged).dictionary, merged.dictionary);
  // The first words two writers add at the same time.
  const first = blank();
  assert.deepEqual(
    reconcile(
      first,
      { ...first, dictionary: ["one"] },
      { ...first, dictionary: ["two"] },
    ).dictionary,
    ["one", "two"],
  );
});

test("Greek fiction is left alone, in dialogue, capitals and older accents", () => {
  for (const text of [
    "Ο Γιάννης κοίταξε τη Μαρία. «Πού ήσουν;» ρώτησε σιγά σιγά.",
    "– Δεν ξέρω… ψιθύρισε. Απ’ όλα όσα έγιναν, φέρ’ το εδώ, δώσ’ μου το.",
    "Ήρθε η κ. Παπαδοπούλου, δηλ. η γειτόνισσα, κι έφερε μήλα κ.λπ. για όλους.",
    "Το παράθυρό της ήταν ανοιχτό. Ό,τι κι αν γίνει, θα ’ρθω. Το βιβλίο του του άρεσε.",
    "Ξεροκατάπιε και μισόκλεισε τα μάτια. Οι δε άλλοι γελούσαν. Πωπώ, χαχαχα! Αααα!",
    "ΕΣΩΤΕΡΙΚΟ. ΚΑΦΕΝΕΙΟ – ΝΥΧΤΑ",
    "Τὸ παράθυρο ἦταν ἀνοιχτὸ στὴν θάλασσα.",
    "Φορούσε jeans και είπε okay στον φίλο του.",
  ])
    assert.deepEqual(proof(text, []), [], text);
  // A Codex name covers its other cases.
  assert.deepEqual(
    words("Είδα τον Θράνδουλο με το σπαθί του Θράνδουλου.", ["Θράνδουλος"]),
    [],
  );
});

test("Greek slips come with their fix", () => {
  const text =
    "Που πήγες χθες; Η θάλασσα ηταν ήρεμη και και κρύα. Ο δάσκαλοσ μίλησε με " +
    "τη Αθηνά , αλλά δε ήξερε. Ο Μαρίa γέλασε. έφυγε για το βουνό. Γιατί γιά μένα;";
  const found = proof(text, []);
  for (const x of found) {
    assert.equal(text.substr(x.at, x.word.length), x.word);
    assert.equal(x.lang, "el");
  }
  assert.deepEqual(
    found.map((x) => [x.word, x.fixes?.[0]]),
    [
      ["Που", "Πού"],
      ["ηταν", "ήταν"],
      ["και και", "και"],
      ["δάσκαλοσ", "δάσκαλος"],
      ["τη", "την"],
      ["Αθηνά ,", "Αθηνά,"],
      ["δε", "δεν"],
      ["Μαρίa", "Μαρία"],
      ["έφυγε", "Έφυγε"],
      ["γιά", "για"],
    ],
  );
  for (const [slip, fix] of [
    ["θαλασα", "θάλασσα"],
    ["παράθηρο", "παράθυρο"],
    ["Σπίτη", "Σπίτι"],
    ["θέλο", "θέλω"],
    ["άνθροπος", "άνθρωπος"],
  ])
    assert.equal(suggest(slip, "el")[0], fix);
});

test("other languages accept their own prose and find slips", () => {
  for (const [lang, text, slip, fix] of [
    [
      "fr",
      "« Où étais-tu ? » demanda-t-elle. L’homme regardait l’eau jusqu’à ce soir ; nous nous taisons !",
      "tristment",
      "tristement",
    ],
    [
      "de",
      "„Wo warst du?“, fragte sie. Die Frau, die die Haustür- und Fensterschlüssel suchte, seufzte im Straßengraben.",
      "Zeittung",
      "Zeitung",
    ],
    [
      "es",
      "—¿Dónde estabas? —preguntó ella. ¡Dímelo ya! El Sr. García llegó muy muy tarde.",
      "anoshe",
      "anoche",
    ],
    [
      "it",
      "«Dov’eri?» chiese lei. Piano piano, l’uomo si avvicinò all’acqua. Quest’anno c’è un po’ di pace.",
      "pescattore",
      "pescatore",
    ],
    [
      "pt",
      "— Onde você estava? — perguntou ela. Ele queria levantá-lo e fazê-la sorrir com um copo d’água.",
      "janella",
      "janela",
    ],
    [
      "nl",
      "‘Waar was je?’ vroeg ze. Zo’n man, zei ze ’s avonds, heeft foto’s van de voordeursleutel.",
      "keukentafl",
      "keukentafel",
    ],
  ] as const) {
    assert.equal(languagesOf(text)[0], lang);
    assert.deepEqual(proof(text, []), [], text);
    assert.deepEqual(
      proof(slip, [], [lang]).map((x) => [x.word, x.lang]),
      [[slip, lang]],
    );
    assert.equal(suggest(slip, lang)[0], fix);
  }
  assert.deepEqual(words("O autocarro e o ônibus não são do telemóvel."), []);
});

test("languages are recognised for each paragraph, or chosen", () => {
  const mixed =
    "Mara walked to the harbour and she said nothing. It was teh end.\n" +
    "Ο Πέτρος γράφει ένα βιβλίο με πολλά λάθι.\n" +
    "Der Mann ging nach Hause und die Zeittung war nicht da.";
  assert.deepEqual(languagesOf(mixed).toSorted(), ["de", "el", "en"]);
  assert.deepEqual(
    proof(mixed, []).map((x) => [x.word, x.lang]),
    [
      ["teh", "en"],
      ["λάθι", "el"],
      ["Zeittung", "de"],
    ],
  );
  // Only the chosen language is checked. Other alphabets are left alone.
  assert.deepEqual(
    proof("Only teh English here, with ένα λάθι.", [], ["en"]).map(
      (x) => x.word,
    ),
    ["teh"],
  );
  assert.deepEqual(proof("Ένα βιβλίο and teh rest.", [], ["el"]), []);
  // Too little text to tell, or a language without a dictionary.
  assert.deepEqual(languagesOf(""), ["en"]);
  assert.deepEqual(languagesOf("Привет, как дела?"), ["en"]);
  assert.deepEqual(readLanguages(["nl", "el", "xx", 3]), ["el", "nl"]);
  assert.deepEqual(readLanguages(undefined), []);
});

test("text in a language without a dictionary stays unmarked", () => {
  for (const text of [
    "Jag gick hem i går kväll och såg att dörren stod öppen, men ingen var där.",
    "Ash nazg durbatulûk, ash nazg gimbatul, ash nazg thrakatulûk agh burzum.",
    "Привет, как дела? Я не знаю, где мой дом сегодня.",
  ]) {
    const mixed = review("She saw teh boat and she left.\n" + text, []);
    assert.deepEqual(
      mixed.findings.map((x) => x.word),
      ["teh"],
    );
    assert.equal(mixed.foreign, true);
  }
  assert.equal(review("She saw teh boat and she left.", []).foreign, false);
  // Names are not a foreign language, and a chosen language checks everything.
  assert.equal(
    review("Voss, Tollen Brask, Ivo Kerr and Lanna Quill met Brannoch.", [])
      .foreign,
    false,
  );
  assert.ok(proof("Jag gick hem i går kväll och såg dörren.", [], ["en"])[0]);
  // A short paragraph keeps the languages of its scene.
  assert.deepEqual(review("Zeittung.", [], [], ["de"]).languages, ["de"]);
});

test("a language choice is saved with the project and merges", () => {
  const base = blank(),
    local = { ...structuredClone(base), proofLanguages: ["el"] },
    remote = { ...structuredClone(base), proofLanguages: ["en"] };
  assert.deepEqual(schema.parse(local).proofLanguages, ["el"]);
  assert.deepEqual(reconcile(base, local, base).proofLanguages, ["el"]);
  assert.deepEqual(reconcile(base, local, remote).proofLanguages, ["el"]);
});

test("a project's language is checked with the closest dictionary", () => {
  assert.equal(proofLanguage("en-GB"), "en");
  assert.equal(proofLanguage("pt-BR"), "pt");
  assert.equal(proofLanguage("pt-PT"), "pt-pt");
  assert.equal(proofLanguage("EL"), "el");
  assert.equal(proofLanguage("pl"), undefined);
  assert.equal(proofLanguage(), undefined);
  // A line too short to recognise is read in the project's language.
  assert.deepEqual(languagesOf("Anna.", ["fr"]), ["fr"]);
});

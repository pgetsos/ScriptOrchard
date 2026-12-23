import assert from "node:assert/strict";
import { test } from "node:test";

const { compare, read } = await import(String("../ci/i18n.mjs"));

test("each form of a text with a number has the tags of one English form", () => {
  const { keys } = read(
    "src/x.tsx",
    `import { T } from "./i18n";
    const X = () => <T n={2} text={{ one: "{n}<1> scene</1>", other: "{n}<1> scenes</1>" }} parts={{ 1: <i /> }} />;`,
  );
  const good = {
    "{n}<1> scenes</1>|one": "{n}<1> σκηνή</1>",
    "{n}<1> scenes</1>|other": "{n}<1> σκηνές</1>",
  };
  assert.deepEqual(compare(keys, "el", good).problems, []);
  assert.deepEqual(
    compare(keys, "el", { ...good, "{n}<1> scenes</1>|one": "{n} σκηνή" })
      .problems,
    ["the tags differ: {n}<1> scenes</1>|one"],
  );
});

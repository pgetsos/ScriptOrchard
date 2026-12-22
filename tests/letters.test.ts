import { test } from "node:test";
import assert from "node:assert/strict";
import { keyProblem, suggestKey } from "../shared/game.ts";
import { toLatin } from "../shared/letters.ts";

test("Greek and Cyrillic titles give readable code keys", () => {
  const key = (title: string) => suggestKey(title, [], "x", "var");
  for (const [title, expected] of [
    ["Εμπιστοσύνη στη Μίρα", "empistosyni_sti_mira"],
    ["Ούζο & αυγά", "ouzo_avga"],
    ["Ψυχή", "psychi"],
    ["ΦΙΛΙΑ", "filia"],
    ["Доверие", "doverie"],
    ["Щука и ёж", "shchuka_i_yozh"],
    ["Зелений їжак", "zeleniy_yizhak"],
    ["Љубав", "ljubav"],
    ["Straße nach Ærø", "strasse_nach_aero"],
    ["İstanbul", "istanbul"],
    ["Trust in Mira", "trust_in_mira"],
    ["ъ", ""],
    ["信頼", ""],
  ]) {
    assert.equal(key(title), expected, title);
    assert.equal(keyProblem([], "x", key(title)), "");
  }
  assert.equal(
    suggestKey("Φιλία", [{ id: "y", key: "filia" }], "x", "var"),
    "filia_2",
  );
  assert.equal(toLatin("ου"), "ou");
  assert.equal(toLatin("α"), "a");
});

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  format,
  isNewDestination,
  label,
  parse,
  projectAddress,
  resolveBook,
  slug,
} from "../src/route.ts";

test("workspace addresses round-trip through parse and format", () => {
  const cases: [string, object][] = [
    ["#/main/manuscript/s1", { book: "main", page: "Manuscript", item: "s1" }],
    ["#/main/codex/e1", { book: "main", page: "Codex", item: "e1" }],
    ["#/main/codex", { book: "main", page: "Codex" }],
    [
      "#/b2/game/scene-overview/l9",
      { book: "b2", page: "Game", sub: "scene-overview", item: "l9" },
    ],
    ["#/b2/game/flowchart", { book: "b2", page: "Game", sub: "flowchart" }],
    ["#/main/board", { book: "main", page: "Board" }],
    [
      "#/main/board/corkboard",
      { book: "main", page: "Board", sub: "corkboard" },
    ],
    ["#/main/world/maps", { book: "main", page: "World", sub: "maps" }],
    ["#/main/review", { book: "main", page: "Review" }],
    ["#/main/snippets", { book: "main", page: "Snippets" }],
    ["#/projects", { page: "Projects" }],
    ["#/settings/appearance", { page: "Settings", sub: "appearance" }],
  ];
  for (const [hash, route] of cases) {
    assert.deepEqual(parse(hash), route, hash);
    assert.equal(format(parse(hash)!), hash);
  }
});

test("formatting uses labels and keeps the short Board address", () => {
  assert.equal(
    format({ book: "main", page: "Game", sub: "Story map", item: "x" }),
    "#/main/game/story-map/x",
  );
  assert.equal(
    format({ book: "main", page: "Board", sub: "Chapters" }),
    "#/main/board",
  );
  assert.equal(
    format({ book: "main", page: "Board", sub: "Outline" }),
    "#/main/board/outline",
  );
  assert.equal(format({ page: "Settings", sub: "AI" }), "#/settings/ai");
  assert.equal(
    format({ book: "main", page: "Codex", item: "" }),
    "#/main/codex",
  );
  // A line without a view would be ambiguous, so it is left out.
  assert.equal(
    format({ book: "main", page: "Game", item: "x" }),
    "#/main/game",
  );
  assert.equal(
    format({ book: "a b/c", page: "Manuscript", item: "é" }),
    "#/a%20b%2Fc/manuscript/%C3%A9",
  );
  assert.deepEqual(parse("#/a%20b%2Fc/manuscript/%C3%A9"), {
    book: "a b/c",
    page: "Manuscript",
    item: "é",
  });
});

test("unknown, legacy and malformed hashes are not routes", () => {
  for (const hash of [
    "",
    "#",
    "#/",
    "#capture=hello",
    "#/main/nowhere",
    "#/main/%E0%A4%A",
  ])
    assert.equal(parse(hash), null, hash);
  assert.deepEqual(parse("#/main"), { book: "main", page: "Manuscript" });
  assert.deepEqual(parse("#/main/settings/workspace"), {
    book: "main",
    page: "Settings",
    sub: "workspace",
  });
  assert.deepEqual(parse("#/main/MANUSCRIPT"), {
    book: "main",
    page: "Manuscript",
  });
});

test("tab slugs map back to their labels", () => {
  const tabs = ["Dialogue", "Scene overview", "Story map"];
  assert.equal(slug("Scene overview"), "scene-overview");
  assert.equal(label("scene-overview", tabs), "Scene overview");
  assert.equal(label("Story map", tabs), "Story map");
  assert.equal(label("missing", tabs), undefined);
  assert.equal(label(undefined, tabs), undefined);
});

test("destinations push history while selections replace it", () => {
  const scene = (item: string) => ({ book: "main", page: "Manuscript", item });
  assert.equal(isNewDestination(null, scene("a")), false);
  assert.equal(isNewDestination(scene("a"), scene("b")), false);
  assert.equal(
    isNewDestination(scene("a"), { book: "main", page: "Codex" }),
    true,
  );
  const game = (sub: string, item?: string) => ({
    book: "main",
    page: "Game",
    sub,
    item,
  });
  assert.equal(
    isNewDestination(game("Dialogue", "1"), game("dialogue", "2")),
    false,
  );
  assert.equal(
    isNewDestination(game("Dialogue", "1"), game("Flowchart", "1")),
    true,
  );
  const codex = (item?: string) => ({ book: "main", page: "Codex", item });
  assert.equal(isNewDestination(codex(), codex("e1")), true);
  assert.equal(isNewDestination(codex("new"), codex("e1")), false);
  assert.equal(
    isNewDestination(
      { page: "Settings", sub: "Account" },
      { page: "Settings", sub: "AI" },
    ),
    true,
  );
});

test("the project comes from the route, then ?book=, then main", () => {
  assert.equal(resolveBook("#/b1/codex", "?book=b2"), "b1");
  assert.equal(resolveBook("#/settings/account", "?book=b2"), "b2");
  assert.equal(resolveBook("#/projects", ""), "main");
  assert.equal(resolveBook("#capture=note", "?book=b3"), "b3");
  assert.equal(projectAddress("b 1"), "/?book=b%201#/b%201/manuscript");
});

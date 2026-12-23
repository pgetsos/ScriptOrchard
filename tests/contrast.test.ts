import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Every pair of colours that appears together, in the three themes. Text needs
// 4.5:1 and the edges of controls, icons and marks 3:1 (WCAG 1.4.3, 1.4.11).

const all = readFileSync("src/tokens.css", "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);
const split = all.indexOf("@media (prefers-contrast: more)");
function block(selector: string, css = all.slice(0, split)) {
  const start = css.indexOf(selector + " {");
  assert.ok(start >= 0, selector);
  return Object.fromEntries(
    [
      ...css
        .slice(start, css.indexOf("}", start))
        .matchAll(/(--[\w-]+):\s*([^;]+);/g),
    ].map((m) => [m[1].slice(2), m[2].trim()]),
  );
}
type Colours = Record<string, string>;
const usual = block(":root");
const themes: Record<string, Colours> = {
  Midnight: usual,
  Paper: { ...usual, ...block(':root[data-theme="Paper"]') },
  Forest: { ...usual, ...block(':root[data-theme="Forest"]') },
};

const stronger = (selector: string) => block(selector, all.slice(split));
const strong: Record<string, Colours> = {
  Midnight: { ...themes.Midnight, ...stronger(":root") },
  Paper: {
    ...themes.Paper,
    ...stronger(":root"),
    ...stronger(':root[data-theme="Paper"]'),
  },
  Forest: {
    ...themes.Forest,
    ...stronger(":root"),
    ...stronger(':root[data-theme="Forest"]'),
  },
};

type RGBA = [number, number, number, number];
function parse(colours: Colours, name: string): RGBA {
  const value = colours[name] ?? name;
  const other = /^var\(--([\w-]+)\)$/.exec(value);
  if (other) return parse(colours, other[1]);
  const hex = /^#([0-9a-f]+)$/i.exec(value)?.[1];
  assert.ok(hex, name + " is not a colour: " + value);
  const full = hex.length < 6 ? [...hex].map((c) => c + c).join("") : hex;
  const [r, g, b, a = 255] = full.match(/../g)!.map((x) => parseInt(x, 16));
  return [r, g, b, a / 255];
}
/** A see-through colour on top of others: "hover on card". */
function resolve(colours: Colours, names: string): RGBA {
  return names
    .split(" on ")
    .map((name) => parse(colours, name))
    .reduceRight((below, [r, g, b, a]) => [
      r * a + below[0] * (1 - a),
      g * a + below[1] * (1 - a),
      b * a + below[2] * (1 - a),
      1,
    ]);
}
function luminance([r, g, b]: RGBA) {
  const [x, y, z] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * x + 0.7152 * y + 0.0722 * z;
}
function contrast(colours: Colours, front: string, back: string) {
  const below = resolve(colours, back),
    above = resolve(colours, front + " on " + back);
  const [light, dark] = [luminance(above), luminance(below)].sort(
    (a, b) => b - a,
  );
  return (light + 0.05) / (dark + 0.05);
}

const surfaces = ["base", "rail", "card", "header", "field"];
const touched = ["hover", "row-hover", "tint", "tint-hover"].flatMap((x) =>
  ["base", "rail", "card"].map((y) => x + " on " + y),
);
const everywhere = [...surfaces, ...touched, "active"];
const pairs: [minimum: number, front: string[], back: string[]][] = [
  // Text
  [4.5, ["ink", "dim", "accent"], everywhere],
  [4.5, ["prose"], ["base", "card"]],
  [4.5, ["danger"], [...surfaces, ...touched]],
  [4.5, ["active-ink"], ["active", "active-hover"]],
  [4.5, ["on-accent"], ["accent", "accent-hover"]],
  [4.5, ["on-danger"], ["danger-fill"]],
  [4.5, ["on-notice"], ["notice"]],
  [4.5, ["on-found"], ["found"]],
  [4.5, ["on-added"], ["added"]],
  [4.5, ["on-removed"], ["removed"]],
  [4.5, ["on-peer"], ["peer"]],
  [4.5, ["ink"], ["note-fill on base", "peer-range on base"]],
  [4.5, ["series-2", "series-4"], ["base", "card"]],
  // Edges of controls, icons and marks
  [3, ["control-edge"], ["base", "rail", "card", "header", "field"]],
  [3, ["ok", "link-line", "reference", "note", "peer"], ["base", "header"]],
  [3, ["accent", "danger-fill"], everywhere],
  [3, ["series-1", "series-2", "series-3", "series-4"], ["base", "card"]],
];

/** With more contrast text gets 7:1 and every line 3:1. */
const strongPairs: typeof pairs = [
  ...pairs,
  [7, ["ink", "dim", "accent"], everywhere],
  [3, ["edge", "edge-soft", "card-edge", "rule"], ["base", "rail", "card"]],
  [4.5, ["control-edge"], [...surfaces]],
];

for (const [label, sets, wanted] of [
  ["", themes, pairs],
  [" with more contrast", strong, strongPairs],
] as const)
  for (const [name, colours] of Object.entries(sets))
    test("colours can be told apart in " + name + label, () => {
      const weak = wanted.flatMap(([minimum, fronts, backs]) =>
        fronts.flatMap((front) =>
          backs.flatMap((back) => {
            const ratio = contrast(colours, front, back);
            return ratio < minimum
              ? [`${front} on ${back}: ${ratio.toFixed(2)}, needs ${minimum}`]
              : [];
          }),
        ),
      );
      assert.deepEqual(weak, []);
    });

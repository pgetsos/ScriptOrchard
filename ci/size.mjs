import { readFileSync, readdirSync } from "node:fs";
import { gzipSync } from "node:zlib";

// Stops a build whose first screen has grown. What index.html asks for has to
// arrive before anything shows. Everything else loads when it is needed, see
// src/parts.ts. Saving, merging and the offline copy belong to the first
// script: they have to work from the first word on. Sizes are compressed, in
// kB of 1000 bytes.
const budget = { script: 145, style: 25, part: 105 };

const size = (file) =>
  gzipSync(readFileSync("dist/assets/" + file), { level: 9 }).length / 1000;
const html = readFileSync("dist/index.html", "utf8");
const files = readdirSync("dist/assets").map((name) => ({
  name,
  kB: size(name),
  first: html.includes("/assets/" + name),
}));
const sum = (list) => list.reduce((n, x) => n + x.kB, 0);
const scripts = files.filter((x) => x.name.endsWith(".js"));
const later = scripts
  .filter((x) => !x.first && !x.name.includes("worker"))
  .sort((a, b) => b.kB - a.kB);

const checks = [
  ["First script", sum(scripts.filter((x) => x.first)), budget.script],
  [
    "First styles",
    sum(files.filter((x) => x.first && x.name.endsWith(".css"))),
    budget.style,
  ],
  ["Largest part, " + later[0].name, later[0].kB, budget.part],
];
for (const [name, kB, most] of checks) {
  if (!kB) throw Error(name + " is missing from dist/.");
  console.log(`${name}: ${kB.toFixed(1)} kB of ${most} kB`);
}
if (checks.some(([, kB, most]) => kB > most)) {
  console.error(
    "Over the size budget in ci/size.mjs. Load what the first screen doesn't need from src/parts.ts, or raise the budget and say why.",
  );
  process.exitCode = 1;
}

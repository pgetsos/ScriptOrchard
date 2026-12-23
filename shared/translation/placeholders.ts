import { english, message, type Say } from "../message.ts";

// The parts of a text that belong to the game and not to the language:
// variables, formatting and plural rules. A translation has to keep them.

// Formatting that Godot understands. Other words in brackets, such as
// "[sighs]", are text.
const bbcode =
  "b|i|u|s|code|center|left|right|fill|indent|url|img|font|font_size|color|" +
  "bgcolor|fgcolor|outline_size|outline_color|table|cell|ul|ol|li|lb|rb|" +
  "wave|tornado|shake|fade|rainbow|pulse|hint|p|br|lang|dropcap";
// Every part has a limit, so a long text without an end costs nothing.
const sign = new RegExp(
  [
    "\\{\\{[^{}\\n]{1,100}\\}\\}", // {{name}}
    "\\$\\{[^{}\\n]{1,100}\\}", // ${name}
    "\\{[\\p{L}\\d_$][\\p{L}\\d_.:$-]{0,99}\\}", // {name}, {0}
    "%\\([\\w.]{1,60}\\)[sdifgxX]", // %(name)s
    "%%",
    "(?<!\\d)%(?:\\d{1,2}\\$)?[-+0#]{0,3}\\d{0,4}(?:\\.\\d{1,3})?[sdifgxXeEc]",
    "\\$[A-Za-z_]\\w{0,60}", // $name
    "<\\/?[A-Za-z][^<>\\n]{0,200}>",
    "\\[\\/?(?:" + bbcode + ")(?:[= ][^\\[\\]\\n]{0,200})?\\]",
  ].join("|"),
  "gu",
);
/** Variables and formatting in a text, from first to last. */
export const signs = (text: string) =>
  [...text.matchAll(sign)].map((m) => ({ text: m[0], at: m.index }));

type Rule = {
  name: string;
  kind: string;
  /** The text for each case, such as "one" and "other". */
  cases: Map<string, string>;
  from: number;
  to: number;
};
const ruleStart =
  /\{\s{0,20}([\p{L}\d_]{1,60})\s{0,20},\s{0,20}(plural|selectordinal|select)\s{0,20},/uy;
const caseStart = /\s*(?:offset:\d{1,6}\s*)?([^\s{},]{1,60})\s*\{/y;
const ruleEnd = /\s*\}/y;
/** Where the brace that is already open closes, or -1. */
function closing(text: string, from: number) {
  let depth = 1;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === "'" && (text[i + 1] === "{" || text[i + 1] === "}")) {
      // ICU writes a brace that is only text as '{'.
      i = text.indexOf("'", i + 2);
      if (i < 0) return -1;
    } else if (c === "{") depth++;
    else if (c === "}" && !--depth) return i;
  }
  return -1;
}
/** Plural and select rules in the ICU format. */
function rulesOf(text: string) {
  const rules: Rule[] = [];
  for (let at = 0; (at = text.indexOf("{", at)) >= 0;) {
    ruleStart.lastIndex = at;
    const found = ruleStart.exec(text);
    if (!found) {
      at++;
      continue;
    }
    const cases = new Map<string, string>();
    let to = ruleStart.lastIndex;
    for (;;) {
      ruleEnd.lastIndex = caseStart.lastIndex = to;
      if (cases.size && ruleEnd.test(text)) {
        to = ruleEnd.lastIndex;
        break;
      }
      const next = caseStart.exec(text);
      const end = next ? closing(text, caseStart.lastIndex) : -1;
      // Nothing after a damaged rule can be told apart from it.
      if (!next || end < 0 || cases.has(next[1]))
        return { rules, damaged: found[1] };
      cases.set(next[1], text.slice(caseStart.lastIndex, end));
      to = end + 1;
    }
    rules.push({ name: found[1], kind: found[2], cases, from: at, to });
    at = to;
  }
  return { rules, damaged: "" };
}
/** Whether a text has forms for different numbers or cases. */
export const hasRules = (text: string) => {
  const { rules, damaged } = rulesOf(text);
  return rules.length > 0 || !!damaged;
};
function parse(text: string, plural: boolean) {
  const { rules, damaged } = rulesOf(text);
  let plain = "",
    at = 0;
  for (const rule of rules) {
    plain += text.slice(at, rule.from) + " ";
    at = rule.to;
  }
  plain += text.slice(at);
  const found = signs(plain).map((s) => s.text);
  if (plural && plain.includes("#")) found.push("#");
  return { rules, damaged, found };
}
function everySign(
  text: string,
  plural = false,
  depth = 0,
  all = new Set<string>(),
) {
  const { rules, found } = parse(text, plural);
  for (const x of found) all.add(x);
  if (depth < 8)
    for (const rule of rules)
      for (const part of rule.cases.values())
        everySign(part, plural || rule.kind !== "select", depth + 1, all);
  return all;
}
const formsOf = new Map<string, Set<string>>();
/** The forms a language uses when it counts from 0 to 200. */
function forms(language: string, kind: string) {
  const key = kind + " " + language;
  let known = formsOf.get(key);
  if (!known) {
    known = new Set(["other"]);
    try {
      const type = kind === "plural" ? "cardinal" : "ordinal",
        rules = new Intl.PluralRules(language, { type });
      for (let n = 0; n <= 200; n++) known.add(rules.select(n));
    } catch {
      // Not a language the browser knows.
    }
    formsOf.set(key, known);
  }
  return known;
}
const caseName = /^(?:zero|one|two|few|many|other|=\d{1,9})$/;

/** What a translation lost or added, in words. Empty when all is well. */
export function signProblems(
  source: string,
  target: string,
  language: string,
  say: Say = english,
): string[] {
  const problems = new Set<string>();
  const known = everySign(source);
  known.add("#");
  const unknown = (name: string) =>
    say(message("“{name}” is not in the source text", { name }));
  function compare(a: string, b: string, plural: boolean, depth: number) {
    const from = parse(a, plural),
      to = parse(b, plural);
    if (from.damaged || depth > 8) return;
    if (to.damaged)
      return void problems.add(
        say(message("The rule for “{name}” is damaged", { name: to.damaged })),
      );
    const count = new Map<string, number>();
    for (const x of from.found) count.set(x, (count.get(x) ?? 0) + 1);
    for (const x of to.found) count.set(x, (count.get(x) ?? 0) - 1);
    for (const [x, n] of count)
      if (n)
        problems.add(
          n > 0
            ? say(message("“{name}” is missing", { name: x }))
            : known.has(x)
              ? say(message("“{name}” is there too often", { name: x }))
              : unknown(x),
        );
    const left = new Map<string, Rule[]>();
    const key = (rule: Rule) => rule.kind + " " + rule.name;
    for (const rule of to.rules.toReversed()) {
      const same = left.get(key(rule));
      if (same) same.push(rule);
      else left.set(key(rule), [rule]);
    }
    for (const rule of from.rules) {
      const cases = left.get(key(rule))?.pop()?.cases;
      if (!cases) {
        problems.add(
          say(message("The rule for “{name}” is missing", { name: rule.name })),
        );
        continue;
      }
      const counts = rule.kind !== "select";
      const needed = counts ? forms(language, rule.kind) : rule.cases.keys();
      for (const name of needed)
        if (!cases.has(name))
          problems.add(
            say(
              message("The rule for “{name}” needs the form “{form}”", {
                name: rule.name,
                form: name,
              }),
            ),
          );
      for (const [name, text] of cases) {
        if (counts ? !caseName.test(name) : !rule.cases.has(name))
          problems.add(
            say(
              message("The rule for “{name}” has the unknown form “{form}”", {
                name: rule.name,
                form: name,
              }),
            ),
          );
        for (const x of everySign(text, counts || plural))
          if (!known.has(x)) problems.add(unknown(x));
      }
      const [one, two] = [rule.cases.get("other"), cases.get("other")];
      if (one !== undefined && two !== undefined)
        compare(one, two, counts || plural, depth + 1);
    }
    for (const [rule] of left.values())
      if (rule)
        problems.add(
          say(
            message("The rule for “{name}” is not in the source text", {
              name: rule.name,
            }),
          ),
        );
  }
  compare(source, target, false, 0);
  return [...problems];
}

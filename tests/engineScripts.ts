// Small interpreters for the parts of Ink, Yarn and SugarCube that the exports
// use. They follow the published rules of each language and refuse everything
// else, so a sign that lost its escape fails a test instead of being guessed.

export type Shown = { texts: string[]; choices: string[] };
export type Session = {
  /** Starts a conversation by name and shows it up to the first choices. */
  start: (name: string) => Shown;
  pick: (index: number) => Shown;
  value: (name: string) => number;
  set: (name: string, value: number) => void;
};
/** A conversation without choices can go in circles. */
const most = 40;
const bad = (what: string, where: string): never => {
  throw Error(what + ": " + where);
};

type Values = Map<string, number>;
/**
 * Works out a test or a sum. Ink and Yarn give && and || the same rank, so
 * the two may only meet with brackets between them. Both keep numbers with
 * decimals in 32 bits.
 */
function evaluate(
  source: string,
  values: Values,
  variable: RegExp,
  narrow: boolean,
): number | boolean {
  const tokens =
    source.match(
      /\d+(?:\.\d+)?|\$?[A-Za-z_]\w*|&&|\|\||[=!<>]=|[-+<>!()]|\S/g,
    ) ?? [];
  let at = 0;
  const fit = (n: number) =>
    narrow && !Number.isInteger(n) ? Math.fround(n) : n;
  const number = (x: number | boolean) =>
    typeof x === "number" ? x : bad("Not a number", source);
  const truth = (x: number | boolean) =>
    typeof x === "boolean" ? x : bad("Not a test", source);
  function single(): number | boolean {
    const token = tokens[at++] ?? bad("Ends too soon", source);
    if (token === "!") return !truth(single());
    if (token === "-") return -number(single());
    if (token === "(") {
      const inner = test();
      if (tokens[at++] !== ")") bad("Missing bracket", source);
      return inner;
    }
    if (token === "true" || token === "false") return token === "true";
    if (/^\d/.test(token)) return fit(Number(token));
    if (!variable.test(token)) bad("Unknown sign " + token, source);
    return values.get(token.replace("$", "")) ?? bad("No variable", token);
  }
  function sum() {
    let left = single();
    while (tokens[at] === "+" || tokens[at] === "-") {
      const plus = tokens[at++] === "+";
      const right = number(single());
      left = fit(plus ? number(left) + right : number(left) - right);
    }
    return left;
  }
  function comparison() {
    const left = sum(),
      op = tokens[at];
    if (!/^([=!<>]=|[<>])$/.test(op ?? "")) return left;
    at++;
    const [a, b] = [number(left), number(sum())];
    switch (op) {
      case "==":
        return a === b;
      case "!=":
        return a !== b;
      case ">=":
        return a >= b;
      case "<=":
        return a <= b;
      case ">":
        return a > b;
      default:
        return a < b;
    }
  }
  function test(): number | boolean {
    let left = comparison();
    const word = tokens[at];
    if (word !== "&&" && word !== "||") return left;
    while (tokens[at] === "&&" || tokens[at] === "||") {
      if (tokens[at++] !== word) bad("Mixed && and ||", source);
      const right = truth(comparison());
      left = word === "&&" ? truth(left) && right : truth(left) || right;
    }
    return left;
  }
  const result = test();
  if (at !== tokens.length) bad("Unexpected " + tokens[at], source);
  return result;
}

type Go = { to: string } | undefined;

// ---------------------------------------------------------------- Ink

type InkStep =
  | { kind: "text"; text: string }
  | { kind: "set"; name: string; value: string }
  | { kind: "go"; to: string }
  | { kind: "if"; test: string; body: InkStep[] }
  | { kind: "choices"; list: InkChoice[] };
type InkChoice = { test: string; text: string | null; body: InkStep[] };

/** Ink removes comments first, without looking at backslashes. */
const inkComments = (source: string) =>
  source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "");
/** Reads text up to a tag, a closing bracket or the end of the line. */
function inkText(source: string, until = "") {
  let out = "",
    at = 0;
  for (; at < source.length; at++) {
    const c = source[at];
    if (c === "\\") {
      at++;
      if (at >= source.length) bad("A backslash at the end", source);
      out += source[at];
    } else if (c === "#" || c === until) break;
    else if ("{}|[]".includes(c)) bad("Unescaped " + c, source);
    else if (/^(->|<-|<>)/.test(source.slice(at, at + 2)))
      bad("Unescaped arrow", source);
    else out += c;
  }
  return { text: out, rest: source.slice(at) };
}
const inkTags = (rest: string, until = "") => {
  const tags: string[] = [];
  while (rest.startsWith("#")) {
    const next = inkText(rest.slice(1), until);
    tags.push(next.text.trim());
    rest = next.rest;
  }
  return { tags, rest };
};
export function ink(source: string) {
  const lines = inkComments(source)
    .split("\n")
    .map((x) => x.trim());
  const values: Values = new Map();
  const knots = new Map<string, InkStep[]>();
  const tags: string[][] = [];
  const names = new Set<string>();
  const once = (name: string) => {
    if (names.has(name) || !/^[A-Za-z_]\w*$/.test(name))
      bad("A name that is taken or no name", name);
    names.add(name);
  };
  let at = 0;
  function steps(end: (line: string) => boolean): InkStep[] {
    const out: InkStep[] = [];
    while (at < lines.length && !end(lines[at])) {
      const l = lines[at];
      let m;
      if (!l) at++;
      else if ((m = /^\{ (.+):$/.exec(l))) {
        at++;
        const body = steps((x) => x === "}");
        if (lines[at++] !== "}") bad("Missing }", l);
        out.push({ kind: "if", test: m[1], body });
      } else if ((m = /^~ (\w+) = (.+)$/.exec(l))) {
        at++;
        out.push({ kind: "set", name: m[1], value: m[2] });
      } else if ((m = /^-> (\w+)$/.exec(l))) {
        at++;
        out.push({ kind: "go", to: m[1] });
      } else if (l.startsWith("+ ")) {
        const last = out.at(-1);
        const found = choice(l.slice(2), end);
        if (last?.kind === "choices") last.list.push(found);
        else out.push({ kind: "choices", list: [found] });
      } else {
        // These have a meaning at the start of a line.
        if (
          /^[*+\-=~&!]|^(TODO|INCLUDE|VAR|CONST|LIST|EXTERNAL|else)\b/.test(l)
        )
          bad("Unexpected start of a line", l);
        const { text, rest } = inkText(l);
        const found = inkTags(rest);
        if (found.rest) bad("Text after a tag", l);
        const shown = text.replace(/[ \t]+/g, " ").trim();
        if (found.tags.length) tags.push(found.tags);
        out.push({ kind: "text", text: shown });
        at++;
      }
    }
    return out;
  }
  function choice(l: string, end: (line: string) => boolean): InkChoice {
    let test = "true",
      text: string | null = null;
    const m = /^\{ (.+?) \} (?=\[)/.exec(l);
    if (m) {
      test = m[1];
      l = l.slice(m[0].length);
    }
    at++;
    if (l.startsWith("-> "))
      return { test, text, body: [{ kind: "go", to: l.slice(3) }] };
    if (l[0] !== "[") bad("No choice text", l);
    const found = inkText(l.slice(1), "]");
    const after = inkTags(found.rest, "]");
    if (after.rest !== "]") bad("Unexpected end of a choice", l);
    text = found.text.trim();
    if (!text) bad("An empty choice", l);
    return { test, text, body: steps((x) => end(x) || x.startsWith("+ ")) };
  }
  const isKnot = (l: string) => l.startsWith("=");
  // Everything before the first knot.
  const opening: InkStep[] = [];
  while (at < lines.length && !isKnot(lines[at])) {
    const l = lines[at];
    const m = /^VAR (\w+) = (-?\d+(?:\.\d+)?)$/.exec(l);
    if (m) {
      once(m[1]);
      const n = Number(m[2]);
      if (!m[2].includes(".") && Math.abs(n) > 2147483647)
        bad("Too large for a whole number", l);
      values.set(m[1], Math.fround(n) === n ? n : Math.fround(n));
      at++;
    } else opening.push(...steps((x) => isKnot(x) || x.startsWith("VAR ")));
  }
  while (at < lines.length) {
    const m = /^=== (\w+) ===$/.exec(lines[at]) ?? bad("No knot", lines[at]);
    once(m[1]);
    at++;
    knots.set(m[1], steps(isKnot));
  }
  const check = (list: InkStep[]) => {
    for (const s of list) {
      if (s.kind === "go" && s.to !== "DONE" && !knots.has(s.to))
        bad("Unknown knot", s.to);
      if (s.kind === "if") check(s.body);
      if (s.kind === "choices") s.list.forEach((c) => check(c.body));
      if (s.kind === "set" && !values.has(s.name)) bad("No variable", s.name);
    }
  };
  check(opening);
  for (const list of knots.values()) check(list);
  let offered: InkChoice[] = [];
  const work = (x: string) => evaluate(x, values, /^[a-z]\w*$/, true);
  function run(list: InkStep[], shown: Shown): Go | "stop" {
    for (const s of list) {
      if (shown.texts.length >= most) return "stop";
      if (s.kind === "text") shown.texts.push(s.text);
      else if (s.kind === "set") values.set(s.name, work(s.value) as number);
      else if (s.kind === "go") return s;
      else if (s.kind === "if") {
        if (!work(s.test)) continue;
        const next = run(s.body, shown);
        if (next) return next;
      } else {
        const open = s.list.filter((c) => work(c.test));
        offered = open.filter((c) => c.text !== null);
        // The one without text is taken when nothing else is left.
        if (!offered.length)
          return open[0]
            ? run(open[0].body, shown)
            : bad("Ran out of content", "choices");
        shown.choices.push(...offered.map((c) => c.text!));
        return "stop";
      }
    }
    return undefined;
  }
  function follow(list: InkStep[]): Shown {
    const shown: Shown = { texts: [], choices: [] };
    offered = [];
    for (let next = run(list, shown); next !== "stop";) {
      if (!next) bad("Ran out of content", "missing -> DONE");
      const { to } = next as { to: string };
      if (to === "DONE") break;
      next = run(knots.get(to)!, shown);
    }
    return shown;
  }
  return {
    tags,
    opening: () => follow(opening),
    start: (name) => follow(knots.get(name) ?? bad("Unknown knot", name)),
    pick: (i) => follow(offered[i].body),
    value: (name) => values.get(name) ?? bad("No variable", name),
    set: (name, value) => void values.set(name, value),
  } satisfies Session & Record<string, unknown>;
}

// ---------------------------------------------------------------- Yarn

type YarnStep =
  | { kind: "text"; text: string; id: string }
  | { kind: "set"; name: string; value: string }
  | { kind: "go"; to: string }
  | { kind: "stop" }
  | { kind: "if"; test: string; body: YarnStep[] }
  | { kind: "options"; list: YarnOption[] };
type YarnOption = { text: string; test: string; id: string; body: YarnStep[] };

/** One line of text: signs, an optional rule, and its tags. */
function yarnText(source: string) {
  let out = "",
    at = 0,
    test = "true";
  for (; at < source.length; at++) {
    const rest = source.slice(at);
    const c = source[at];
    if (c === "\\") {
      const next = source[++at];
      if (next === "[" || next === "]") out += "\\" + next;
      else if (next && "\\<>{}#/".includes(next)) out += next;
      else bad("Unknown escape", source);
    } else if (rest.startsWith("//")) bad("A comment inside a line", source);
    else if (rest.startsWith('{""}')) at += 3;
    else if (c === "{" || c === "}") bad("Unescaped " + c, source);
    else if (c === "[" || c === "]") bad("Markup", source);
    else if (rest.startsWith("<<")) {
      const m = /^<<if (.+?)>>/.exec(rest) ?? bad("Unknown command", source);
      test = m[1];
      at += m[0].length - 1;
      if (!/^\s*#/.test(source.slice(at + 1))) bad("Text after a rule", source);
    } else if (c === "#") break;
    else out += c;
  }
  const id =
    /^#line:([^\s#$<]+)$/.exec(source.slice(at)) ?? bad("No id", source);
  // The parser for markup reads its own escapes afterwards.
  return { text: out.replace(/\\([[\]])/g, "$1").trim(), test, id: id[1] };
}
export function yarn(source: string) {
  const values: Values = new Map();
  const nodes = new Map<string, YarnStep[]>();
  const ids = new Set<string>();
  const lines = source.split("\n");
  let at = 0;
  const depth = (l: string) => /^ */.exec(l)![0].length;
  function steps(indent: number): YarnStep[] {
    const out: YarnStep[] = [];
    for (; at < lines.length;) {
      const raw = lines[at],
        l = raw.trim();
      if (l === "===" || (l && depth(raw) < indent)) break;
      if (l && depth(raw) > indent) bad("Unexpected indentation", raw);
      let m;
      if (l === "<<endif>>") break;
      at++;
      if (!l || l.startsWith("//")) continue;
      if ((m = /^<<if (.+)>>$/.exec(l))) {
        const body = steps(indent + 4);
        if (lines[at++]?.trim() !== "<<endif>>") bad("Missing endif", raw);
        out.push({ kind: "if", test: m[1], body });
      } else if ((m = /^<<set \$(\w+) to (.+)>>$/.exec(l)))
        out.push({ kind: "set", name: m[1], value: m[2] });
      else if ((m = /^<<jump (\w+)>>$/.exec(l)))
        out.push({ kind: "go", to: m[1] });
      else if (l === "<<stop>>") out.push({ kind: "stop" });
      else if ((m = /^<<declare \$(\w+) = (-?\d+(?:\.\d+)?)>>$/.exec(l))) {
        if (values.has(m[1])) bad("Declared twice", l);
        values.set(m[1], Math.fround(Number(m[2])));
      } else if (l.startsWith("->")) {
        const text = yarnText(l.slice(2));
        once(text.id);
        const option = { ...text, body: steps(indent + 4) };
        const last = out.at(-1);
        if (last?.kind === "options") last.list.push(option);
        else out.push({ kind: "options", list: [option] });
      } else {
        if (/^(=>|<<|---|===)/.test(l)) bad("Unexpected start of a line", l);
        const { text, test, id } = yarnText(l);
        if (test !== "true") bad("A rule on a line", l);
        once(id);
        out.push({ kind: "text", text, id });
      }
    }
    return out;
  }
  const once = (id: string) => {
    if (ids.has(id)) bad("An id is used twice", id);
    ids.add(id);
  };
  while (at < lines.length) {
    if (!lines[at].trim()) {
      at++;
      continue;
    }
    const headers = new Map<string, string>();
    for (; lines[at] !== "---"; at++) {
      const m =
        /^(\w+): ?(.*)$/.exec(lines[at] ?? "") ?? bad("No header", lines[at]);
      headers.set(m[1], m[2]);
    }
    at++;
    const title = headers.get("title") ?? "";
    if (!/^[A-Za-z]\w*$/.test(title) || nodes.has(title))
      bad("A title that is taken or no title", title);
    nodes.set(title, steps(0));
    if (lines[at++] !== "===") bad("A node without an end", title);
  }
  const check = (list: YarnStep[]) => {
    for (const s of list) {
      if (s.kind === "go" && !nodes.has(s.to)) bad("Unknown node", s.to);
      if (s.kind === "if") check(s.body);
      if (s.kind === "options") s.list.forEach((o) => check(o.body));
      if (s.kind === "set" && !values.has(s.name)) bad("No variable", s.name);
    }
  };
  for (const list of nodes.values()) check(list);
  let offered: YarnOption[] = [];
  const work = (x: string) => evaluate(x, values, /^\$[a-z]\w*$/, true);
  function run(list: YarnStep[], shown: Shown): Go | "stop" {
    for (const s of list) {
      if (shown.texts.length >= most || s.kind === "stop") return "stop";
      if (s.kind === "text") shown.texts.push(s.text);
      else if (s.kind === "set") values.set(s.name, work(s.value) as number);
      else if (s.kind === "go") return s;
      else if (s.kind === "if") {
        if (!work(s.test)) continue;
        const next = run(s.body, shown);
        if (next) return next;
      } else {
        offered = s.list.filter((o) => work(o.test));
        shown.choices.push(...offered.map((o) => o.text));
        return "stop";
      }
    }
    return undefined;
  }
  function follow(list: YarnStep[]): Shown {
    const shown: Shown = { texts: [], choices: [] };
    offered = [];
    let next = run(list, shown);
    while (next && next !== "stop") next = run(nodes.get(next.to)!, shown);
    return shown;
  }
  return {
    ids,
    start: (name) => follow(nodes.get(name) ?? bad("Unknown node", name)),
    pick: (i) => follow(offered[i].body),
    value: (name) => values.get(name) ?? bad("No variable", name),
    set: (name, value) => void values.set(name, value),
  } satisfies Session & Record<string, unknown>;
}

// ---------------------------------------------------------------- Twine

export type Passage = { name: string; tags: string; text: string };
/** Reads Twee 3 as its specification says. */
export function twee(source: string) {
  const passages = new Map<string, Passage>();
  for (const part of source.split(/^::/m).slice(1)) {
    const end = part.indexOf("\n");
    const m =
      /^ ((?:\\.|[^\\[\]{}])+?)(?: \[([^\]]*)\])?(?: (\{.*\}))?$/.exec(
        part.slice(0, end),
      ) ?? bad("Not a heading", part.slice(0, end));
    if (m[3]) JSON.parse(m[3]);
    if (passages.has(m[1])) bad("Two passages with one name", m[1]);
    passages.set(m[1], {
      name: m[1],
      tags: m[2] ?? "",
      text: part.slice(end + 1).trimEnd(),
    });
  }
  return passages;
}
type SugarStep =
  | { kind: "text"; text: string }
  | { kind: "set"; name: string; value: string }
  | { kind: "go"; to: string }
  | { kind: "if"; ways: { test: string; body: SugarStep[] }[] }
  | { kind: "link"; text: string; to: string; body: SugarStep[] };
/** Text without signs that mean something to SugarCube. */
function sugarText(source: string) {
  const left = source.replace(/&#\d+;/g, "x");
  if (/[\\`"#$%&*+/<=>@[\]^_{|}~]|''|--/.test(left) || /^[!:]/m.test(left))
    bad("Unescaped sign", source);
  return source.replace(/&#(\d+);/g, (_all, n) =>
    String.fromCharCode(Number(n)),
  );
}
function sugar(source: string): SugarStep[] {
  // The pattern of SugarCube: a macro ends at >> outside quotes and links.
  const tag =
    /\/\*[\s\S]*?\*\/|<<(\/?[a-z]+)(?:\s+((?:"(?:\\.|[^"\\])*"|\[\[[^\r\n]*?\]\]+|[^>"]|>(?!>))*))?>>/g;
  type Open = { name: string; body: SugarStep[]; step?: SugarStep };
  const stack: Open[] = [{ name: "", body: [] }];
  const add = (s: SugarStep) => void stack.at(-1)!.body.push(s);
  let at = 0;
  const text = (to: number) => {
    const part = source.slice(at, to);
    if (part.trim()) add({ kind: "text", text: sugarText(part.trim()) });
  };
  for (const m of source.matchAll(tag)) {
    text(m.index);
    at = m.index + m[0].length;
    const [, name, more = ""] = m;
    if (!name) continue;
    const quoted = /^"(\w+)"$/.exec(more);
    if (name === "set") {
      const [, variable, value] =
        /^\$(\w+) to (.+)$/.exec(more) ?? bad("Not a value", more);
      add({ kind: "set", name: variable, value });
    } else if (name === "goto" && quoted) add({ kind: "go", to: quoted[1] });
    else if (name === "if") {
      const way = { test: more, body: [] as SugarStep[] };
      const step: SugarStep = { kind: "if", ways: [way] };
      add(step);
      stack.push({ name, body: way.body, step });
    } else if (name === "elseif" || name === "else") {
      const open = stack.at(-1)!;
      if (open.step?.kind !== "if") return bad("No <<if>>", source);
      const way = { test: more || "true", body: [] as SugarStep[] };
      open.step.ways.push(way);
      open.body = way.body;
    } else if (name === "link") {
      const [, label, to] =
        /^\[\["((?:[^"\\\]|])*)"\|(\w+)\]\]$/.exec(more) ??
        bad("Not a link", more);
      const step: SugarStep = {
        kind: "link",
        text: sugarText(label),
        to,
        body: [],
      };
      add(step);
      stack.push({ name, body: step.body });
    } else if (name === "/if" || name === "/link") {
      if (stack.pop()!.name !== name.slice(1)) bad("Wrong end", source);
    } else bad("Unknown macro " + name, source);
  }
  text(source.length);
  if (stack.length !== 1) bad("A macro without an end", source);
  return stack[0].body;
}
export function sugarcube(passages: Map<string, Passage>) {
  const values: Values = new Map();
  const parsed = new Map(
    [...passages.values()]
      .filter((p) => !/^Story(Title|Data)$/.test(p.name))
      .map((p) => [p.name, sugar(p.text)]),
  );
  type Link = SugarStep & { kind: "link" };
  let offered: Link[] = [];
  const work = (x: string) => evaluate(x, values, /^\$[a-z]\w*$/, false);
  function run(list: SugarStep[], shown: Shown): Go {
    let go: Go;
    for (const s of list) {
      if (s.kind === "text") shown.texts.push(s.text);
      else if (s.kind === "set") values.set(s.name, work(s.value) as number);
      // SugarCube goes on after <<goto>> and the last one wins.
      else if (s.kind === "go") go = s;
      else if (s.kind === "if") {
        const way = s.ways.find((w) => work(w.test));
        go = (way && run(way.body, shown)) ?? go;
      } else offered.push(s);
    }
    return go;
  }
  run(parsed.get("StoryInit") ?? [], { texts: [], choices: [] });
  function open(name: string): Shown {
    const shown: Shown = { texts: [], choices: [] };
    let go: Go = { to: name };
    while (go && shown.texts.length < most) {
      offered = [];
      if (go.to === "conversation_end") return shown;
      go = run(parsed.get(go.to) ?? bad("Unknown passage", go.to), shown);
      // A link that says Continue is a step without a choice.
      if (!go && offered.length === 1 && offered[0].text === "Continue") {
        run(offered[0].body, shown);
        go = offered[0];
      }
    }
    if (!go) shown.choices.push(...offered.map((l) => l.text));
    return shown;
  }
  return {
    parsed,
    start: open,
    pick(i) {
      const link = offered[i];
      run(link.body, { texts: [], choices: [] });
      return open(link.to);
    },
    value: (name) => values.get(name) ?? bad("No variable", name),
    set: (name, value) => void values.set(name, value),
  } satisfies Session & Record<string, unknown>;
}

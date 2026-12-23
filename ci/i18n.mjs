// Checks the texts of the interface: that they go through t() from
// src/i18n.ts, and that every language in src/locales says the same as the
// code. Part of `npm run lint`.
//
//   node ci/i18n.mjs                 check
//   node ci/i18n.mjs --left [files]  what is left to convert, line by line
//   node ci/i18n.mjs --missing el    the texts a language lacks, as JSON
//   node ci/i18n.mjs --write         sort the languages, drop texts that no
//                                    code uses, shorten the list of what is left
//   node ci/i18n.mjs --allow         let the list grow to what is left now. Only
//                                    for work that began before there was t()
import { parseSync } from "vite";
import { globSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

const localeFiles = "src/locales/*.json",
  leftFile = "ci/i18n-left.json";

/** Texts that are the same in every language. */
const names = new Set([
  "Script Orchard",
  "Desktop Bridge",
  "AGPLv3",
  "Codex",
  "Ctrl",
  "MiB",
  "UTC",
]);
/** Elements whose text people type or press. */
const literal = new Set(["code", "kbd", "pre", "style"]);
/** Attributes of elements and components, and properties, that hold text. */
const shownProps = new Set(
  "aria-label aria-description aria-roledescription aria-valuetext title placeholder alt label hint detail body confirm cancel description".split(
    " ",
  ),
);
/** Functions that show their first argument. */
const showing = new Set(
  "notify say fail warn announce undoable setError setStatus".split(" "),
);
/** Programs beside the server whose messages reach the interface. */
const beside = [
  "packaging/pairing.mjs",
  "packaging/standalone/native.cjs",
  "packaging/standalone/updates.cjs",
  "providers.mjs",
];
/** Data in JSON files that the interface shows. */
const data = { "packaging/standalone/policy.json": ["startup"] };
/** Programs that write to a terminal or a log, not to the browser. */
export const silent = [
  "server/main.ts",
  "server/log.ts",
  "server/migrate.ts",
  "server/database.ts",
  "server/metrics.ts",
  "server/two-step.ts",
  // Programs read these answers.
  "server/routes/api.ts",
];

const letters = /\p{L}/u,
  address = /^[\w./:-]*[./][\w./:-]*$/;
const sentence = /^\p{Lu}[^\n]*\s[^\n]*[.!?…]$/u;
const isText = (value) =>
  typeof value === "string" &&
  letters.test(value) &&
  !address.test(value) &&
  !names.has(value.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ""));
const nameOf = (node) =>
  node?.type === "Identifier" || node?.type === "JSXIdentifier"
    ? node.name
    : node?.type === "MemberExpression" && !node.computed
      ? node.property.name
      : node?.type === "Literal"
        ? String(node.value)
        : undefined;

/** JSX joins lines and drops the space around line breaks. */
export function jsxText(raw) {
  const lines = raw.split("\n");
  return lines
    .map((line, i) =>
      line
        .replace(i ? /^[ \t]+/ : /^$/, "")
        .replace(i < lines.length - 1 ? /[ \t]+$/ : /^$/, ""),
    )
    .filter(Boolean)
    .join(" ")
    .replace(
      /&(amp|lt|gt|quot|nbsp);/g,
      (_, name) =>
        ({ amp: "&", lt: "<", gt: ">", quot: '"', nbsp: "\u00a0" })[name],
    );
}

/**
 * The texts an expression can be: both sides of a condition, and long texts
 * put together with +. `open` is true when it can also be something else.
 */
let constants = new Map();
function textsOf(node) {
  const texts = [];
  let open = false,
    glued = false;
  (function read(node) {
    if (!node) return;
    if (
      /^(Parenthesized|TSAs|TSSatisfies|TSNonNull)Expression$/.test(node.type)
    )
      return read(node.expression);
    if (node.type === "ConditionalExpression")
      return (read(node.consequent), read(node.alternate));
    if (node.type === "LogicalExpression")
      return (read(node.left), read(node.right));
    if (node.type === "Literal")
      return typeof node.value === "string"
        ? void texts.push({ text: node.value, node })
        : undefined;
    // const busy = "…"; at the top of the file
    if (node.type === "Identifier" && constants.has(node.name))
      return void texts.push({ text: constants.get(node.name), node });
    if (node.type === "TemplateLiteral") {
      if (!node.expressions.length)
        return void texts.push({ text: node.quasis[0].value.cooked, node });
      open = true;
      if (node.quasis.some((q) => isText(q.value.cooked))) glued = true;
      return;
    }
    if (node.type === "BinaryExpression" && node.operator === "+") {
      const [left, right] = [textsOf(node.left), textsOf(node.right)];
      if (
        [left, right].every((x) => !x.open && !x.glued && x.texts.length === 1)
      )
        return void texts.push({
          text: left.texts[0].text + right.texts[0].text,
          node,
        });
      open = true;
      if (
        [left, right].some(
          (x) => x.glued || x.texts.some((y) => isText(y.text)),
        )
      )
        glued = true;
      return;
    }
    open = true;
  })(node);
  return { texts, open, glued };
}

/** What one source file says. */
export function read(file, code) {
  const { program, comments, errors } = parseSync(file, code);
  if (errors.length) throw Error(file + ": " + errors[0].message);
  const starts = [0];
  for (const m of code.matchAll(/\n/g)) starts.push(m.index + 1);
  const lineOf = (at) => {
    let low = 0,
      high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] <= at) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  };
  constants = new Map();
  for (const { type, declaration, declarations } of program.body)
    for (const { id, init } of (type === "ExportNamedDeclaration"
      ? declaration?.declarations
      : declarations) ?? []) {
      const { texts, open } = textsOf(init);
      if (texts.length === 1 && !open && id.type === "Identifier")
        constants.set(id.name, texts[0].text);
    }
  const keys = new Map(),
    wrong = [],
    left = [],
    loose = [];
  const interfaceCode = file.startsWith("src/"),
    counted = new Set();
  const add = (text, node) => {
    const line = lineOf(node.start);
    if (text !== text.trim() && text.trim())
      wrong.push({ line, why: "starts or ends with a space", text });
    if (!keys.has(text)) keys.set(text, line);
  };
  const addForms = (node) => {
    const forms = Object.fromEntries(
      (node?.type === "ObjectExpression" ? node.properties : []).map((p) => [
        nameOf(p.key),
        textsOf(p.value).texts[0]?.text,
      ]),
    );
    if (!forms.one || !forms.other)
      return void wrong.push({
        line: lineOf(node?.start ?? 0),
        why: "plural() needs { one, other } with both texts",
        text: "",
      });
    keys.set(forms.other + "|", { line: lineOf(node.start), ...forms });
    counted.add(forms.one).add(forms.other);
  };
  const later = (node, why, text = "") =>
    left.push({ line: lineOf(node.start), why, text });

  // "// not translated: why" on the line of a text, or on the one before it.
  const spared = new Set();
  // "// i18n" before a list: t() gets its texts from there.
  const marks = [];
  for (const { value, start, end } of comments) {
    if (/^\s*not translated\b/.test(value))
      spared.add(
        lineOf(end) +
          (/^[\s{]*$/.test(code.slice(starts[lineOf(start) - 1], start))
            ? 1
            : 0),
      );
    const mark = /^\s*i18n(?::([\w, ]+))?\s*$/.exec(value);
    if (mark)
      marks.push({
        end,
        line: lineOf(start),
        only: mark[1]?.split(",").map((x) => x.trim()),
      });
  }
  // The text inside a tag begins with the line break before its words.
  const isSpared = (node) =>
    spared.has(
      lineOf(
        node.start + (node.type === "JSXText" ? node.value.search(/\S|$/) : 0),
      ),
    );
  function collect({ only, line }, node) {
    let found = 0;
    const take = (text, at) => {
      // "Objects/Items" looks like an address, but this list is for people.
      if (!isText(text) && !/^\p{Lu}[^.:]*\/\p{Lu}/u.test(text)) return;
      found++;
      add(text, at);
    };
    (function visit(node, wanted) {
      if (Array.isArray(node)) return node.forEach((x) => visit(x, wanted));
      if (
        !node ||
        typeof node.type !== "string" ||
        /^TS\w*Type/.test(node.type)
      )
        return;
      if (node.type === "Property") {
        const name = nameOf(node.key);
        if (only?.includes("keys")) take(name, node.key);
        return visit(node.value, !only || only.includes(name));
      }
      if (node.type === "ObjectExpression" && wanted) {
        const names = node.properties.map((p) => nameOf(p.key));
        // The two forms of a text with a number.
        if (names.includes("one") && names.includes("other")) {
          found++;
          return addForms(node);
        }
      }
      if (node.type === "ArrayExpression")
        return node.elements.forEach((x, i) =>
          visit(x, wanted || !!only?.includes(String(i))),
        );
      if (/^(Literal|TemplateLiteral|BinaryExpression)$/.test(node.type)) {
        if (wanted) for (const x of textsOf(node).texts) take(x.text, x.node);
        return;
      }
      for (const [name, value] of Object.entries(node))
        if (name !== "id" && name !== "typeAnnotation") visit(value, wanted);
    })(node, !only);
    if (!found)
      wrong.push({ line, why: "the i18n comment finds no text", text: "" });
  }

  const ours = new Set();
  for (const node of program.body)
    if (
      node.type === "ImportDeclaration" &&
      /(^|\/)i18n(\.ts)?$/.test(node.source.value)
    )
      for (const x of node.specifiers) ours.add(x.local.name);

  // State that the page shows. A setter gets a translated text for {error},
  // and an English one for {t(error)}. State that code compares is English.
  const setters = new Map(),
    compared = new Set();
  if (interfaceCode) {
    const states = new Map(),
      drawn = new Map();
    (function look(node, parent) {
      if (Array.isArray(node)) return node.forEach((x) => look(x, parent));
      if (!node || typeof node.type !== "string") return;
      if (
        node.type === "VariableDeclarator" &&
        node.id.type === "ArrayPattern" &&
        nameOf(node.init?.callee) === "useState" &&
        node.id.elements.length === 2
      )
        states.set(nameOf(node.id.elements[1]), nameOf(node.id.elements[0]));
      if (
        node.type === "JSXExpressionContainer" &&
        /^JSX(Element|Fragment)$/.test(parent?.type)
      ) {
        const { expression } = node;
        const said =
          nameOf(expression.callee) === "t"
            ? expression.arguments[0]
            : expression;
        if (said?.type === "Identifier")
          drawn.set(said.name, said === expression ? "shown" : "said");
      }
      // error === "Sign in", or error.includes("passkey")
      const [value, other] =
        node.type === "BinaryExpression" && /^[!=]==?$/.test(node.operator)
          ? [node.left, node.right]
          : node.type === "CallExpression" &&
              /^(includes|startsWith)$/.test(nameOf(node.callee))
            ? [node.callee.object, node.arguments[0]]
            : [];
      if (value?.type === "Identifier" && isText(other?.value))
        compared.add(value.name);
      for (const value of Object.values(node))
        if (value && typeof value === "object") look(value, node);
    })(program.body);
    for (const [setter, state] of states) {
      if (setter && drawn.has(state)) setters.set(setter, drawn.get(state));
      if (!compared.delete(state)) continue;
      compared.add(setter);
    }
  }

  /** Setters of state that is English, and translated where it is shown. */
  const english = (setter) =>
    setters.get(setter) === "said" ||
    (showing.has(setter) && compared.has(setter));

  // const label = open ? "Hide" : "Show" is shown where the page has {label}.
  const named = new Map();
  (function look(node) {
    if (Array.isArray(node)) return node.forEach(look);
    if (!node || typeof node.type !== "string") return;
    if (node.type === "VariableDeclaration" && node.kind === "const")
      for (const { id, init } of node.declarations)
        if (id.type === "Identifier")
          // Two of one name could be mistaken for each other.
          named.set(id.name, named.has(id.name) ? undefined : init);
    for (const value of Object.values(node))
      if (value && typeof value === "object") look(value);
  })(program.body);

  /** Texts inside an expression that is shown, but not through t(). */
  function bare(node, why) {
    if (!node || isSpared(node)) return;
    const { type } = node;
    if (type === "Identifier") {
      const init = named.get(node.name);
      // Once is enough, however often it is shown.
      named.delete(node.name);
      return bare(init, why);
    }
    if (type === "Literal" || type === "TemplateLiteral") {
      const said =
        type === "Literal"
          ? node.value
          : node.quasis.map((q) => q.value.cooked).join("{}");
      if (isText(said)) later(node, why, said);
      return;
    }
    if (type === "BinaryExpression" && node.operator === "+")
      return (bare(node.left, why), bare(node.right, why));
    if (type === "ConditionalExpression")
      return (bare(node.consequent, why), bare(node.alternate, why));
    if (type === "LogicalExpression")
      return (bare(node.left, why), bare(node.right, why));
    if (/^(Parenthesized|TSAs|TSNonNull)Expression$/.test(type))
      return bare(node.expression, why);
  }

  let depth = 0,
    storing = false;
  const caught = [];
  const seen = new Set();
  function visit(node, parent) {
    if (Array.isArray(node)) return node.forEach((x) => visit(x, parent));
    if (!node || typeof node.type !== "string") return;
    const { type } = node;
    if (/^(ImportDeclaration|TS\w*(Type|Declaration|Signature)\w*)$/.test(type))
      return;
    if (/Statement$|Declaration$|^Property$|^VariableDeclaration$/.test(type)) {
      const mark = marks.find(
        (x) =>
          !seen.has(x) &&
          x.end <= node.start &&
          !code
            .slice(x.end, node.start)
            .replace(/\/\*[^]*?\*\/|\/\/[^\n]*/g, "")
            .trim(),
      );
      if (mark) {
        seen.add(mark);
        collect(mark, node);
      }
    }
    const inner = /Function/.test(type) || type === "MethodDefinition";
    if (inner) depth++;
    let known = 0;
    if (interfaceCode) {
      // A variable called t hides the function.
      if (ours.has("t") && inner)
        for (const p of node.params ?? [])
          if (declares(p, "t"))
            wrong.push({
              line: lineOf(p.start),
              why: "a parameter named t hides t()",
              text: "",
            });
      if (
        type === "VariableDeclarator" &&
        ours.has("t") &&
        declares(node.id, "t")
      )
        wrong.push({
          line: lineOf(node.start),
          why: "a variable named t hides t()",
          text: "",
        });
      if (type === "CatchClause" && node.param)
        known = caught.push(nameOf(node.param)) && 1;
      if (
        type === "CallExpression" &&
        nameOf(node.callee) === "catch" &&
        nameOf(node.arguments[0]?.params?.[0])
      )
        known = caught.push(nameOf(node.arguments[0].params[0])) && 1;
    }
    if (type === "CallExpression" || type === "NewExpression") {
      const name = nameOf(node.callee),
        own = node.callee.type === "Identifier";
      if (storing && /^(t|plural|scene(Title|Label))$/.test(name) && own)
        wrong.push({
          line: lineOf(node.start),
          why: "is saved or sent. Keep it in English",
          text: code.slice(node.start, node.end).slice(0, 60),
        });
      if (own && ours.has(name) && /^(t|plural)$/.test(name)) {
        if (!depth)
          wrong.push({
            line: lineOf(node.start),
            why:
              name +
              "() runs before the language is there. Call it where the text is shown",
            text: "",
          });
        const at = name === "t" ? 0 : 1;
        if (name === "t") {
          const { texts, glued } = textsOf(node.arguments[0]);
          const context = textsOf(node.arguments[2]).texts[0]?.text;
          for (const x of texts)
            add(x.text + (context ? "##" + context : ""), x.node);
          if (glued)
            wrong.push({
              line: lineOf(node.start),
              why: "a sentence is one text. Use {name} for what changes",
              text: "",
            });
          if (!texts.length) visit(node.arguments[0], node);
        } else {
          addForms(node.arguments[1]);
          visit(node.arguments[0], node);
        }
        const values = node.arguments[at + 1];
        if (values?.type === "ObjectExpression")
          for (const p of values.properties) {
            bare(p.value, "goes into a sentence without t()");
            visit(p.value, p);
          }
        if (inner) depth--;
        return;
      }
      const first = node.arguments[0];
      if (own && compared.has(name) && first && translated(first))
        wrong.push({
          line: lineOf(node.start),
          why: "code compares this value. Keep it in English and show t(value)",
          text: "",
        });
      if (/^(message|problem|refusal|remember)$/.test(name) && first) {
        // remember({ text, values }) is read below.
        if (name === "remember");
        else if (first.type === "ObjectExpression") addForms(first);
        else for (const x of textsOf(first).texts) add(x.text, x.node);
      } else if (/^(refuse|failure)$/.test(name) && !interfaceCode) {
        for (const x of node.arguments.flatMap((x) => textsOf(x).texts))
          if (isText(x.text)) add(x.text, x.node);
      } else if (/(^|[a-z])(Error|Refused)$/.test(name) && first) {
        if (!isSpared(node))
          for (const x of textsOf(first).texts)
            if (isText(x.text) && !isSpared(x.node)) add(x.text, x.node);
        if (interfaceCode && textsOf(first).glued && !isSpared(node))
          later(
            node,
            "use problem() from shared/message.ts",
            code.slice(first.start, first.end).slice(0, 60),
          );
      } else if (own && english(name)) {
        for (const x of textsOf(first).texts)
          if (isText(x.text)) add(x.text, x.node);
      } else if (
        interfaceCode &&
        (showing.has(name) || (own && setters.has(name)))
      )
        bare(first, "shown without t()");
      else if (
        interfaceCode &&
        /^toLocale(Date|Time)?String$/.test(name) &&
        !/^src\/(dates|i18n)\.ts$/.test(file)
      )
        later(node, "use src/dates.ts", name + "()");
      else if (
        interfaceCode &&
        node.callee.object?.name === "Intl" &&
        !/^src\/(dates|i18n)\.ts$/.test(file) &&
        name !== "Segmenter"
      )
        later(node, "use src/dates.ts", "Intl." + name);
    }
    if (type === "ObjectExpression") {
      const props = Object.fromEntries(
        node.properties.map((p) => [nameOf(p.key), p.value]),
      );
      if (props.text && props.values) {
        if (props.text.type === "ObjectExpression") addForms(props.text);
        else for (const x of textsOf(props.text).texts) add(x.text, x.node);
      }
    }
    // Errors travel in English, and whoever shows one calls t(error).
    const kept =
      type === "Property" && nameOf(node.key) === "error"
        ? node.value
        : type === "AssignmentExpression" && nameOf(node.left) === "message"
          ? node.right
          : type === "CallExpression" &&
              nameOf(node.callee) === "set" &&
              nameOf(node.callee.object) === "error"
            ? node.arguments[0]
            : undefined;
    if (kept && !isSpared(node))
      for (const x of textsOf(kept).texts)
        if (isText(x.text)) add(x.text, x.node);
    if (interfaceCode) {
      if (
        type === "Property" &&
        !marked(node) &&
        shownProps.has(nameOf(node.key))
      )
        bare(node.value, "shown without t()");
      else if (type === "JSXAttribute" && shownProps.has(nameOf(node.name)))
        bare(
          node.value?.type === "JSXExpressionContainer"
            ? node.value.expression
            : node.value,
          "shown without t()",
        );
      else if (type === "JSXText") {
        const said = jsxText(node.value).trim();
        if (
          isText(said) &&
          !literal.has(nameOf(parent?.openingElement?.name)) &&
          !isSpared(node)
        )
          later(node, "shown without t()", said);
      } else if (
        type === "JSXExpressionContainer" &&
        /^JSX(Element|Fragment)$/.test(parent?.type)
      ) {
        if (!literal.has(nameOf(parent.openingElement?.name)))
          bare(node.expression, "shown without t()");
      } else if (
        type === "Literal" &&
        sentence.test(node.value) &&
        !isSpared(node)
      )
        loose.push(node);
      else if (
        type === "MemberExpression" &&
        node.property.name === "message" &&
        caught.includes(node.object.name) &&
        parent?.type !== "BinaryExpression" &&
        parent?.type !== "MemberExpression" &&
        parent?.type !== "AssignmentExpression" &&
        !(
          parent?.type === "CallExpression" && english(nameOf(parent.callee))
        ) &&
        !isSpared(node)
      )
        later(
          node,
          "show an error with t(error)",
          node.object.name + ".message",
        );
      if (type === "JSXElement") {
        const name = nameOf(node.openingElement.name),
          props = node.openingElement.attributes;
        const prop = (key) => {
          const found = props.find((x) => nameOf(x.name) === key)?.value;
          return found?.type === "JSXExpressionContainer"
            ? found.expression
            : found;
        };
        if (name === "option" && !prop("value") && !isSpared(node))
          later(
            node,
            "an option without a value stores what it shows",
            "<option>",
          );
        if (name === "T" && ours.has("T")) {
          const text = prop("text");
          if (text?.type === "ObjectExpression") addForms(text);
          else for (const x of textsOf(text).texts) add(x.text, x.node);
        }
      }
    }
    const before = storing,
      call = type === "CallExpression" && interfaceCode && nameOf(node.callee);
    if (call && (showing.has(call) || /^(ask|problem|Error)$/.test(call)))
      storing = false;
    // s.update((p) => …) changes the project, and api() sends a request.
    if (call && /^(update|api|compose|post)$/.test(call)) storing = true;
    for (const [key, value] of Object.entries(node))
      if (value && typeof value === "object") {
        if (key === "text" && type === "JSXAttribute") continue;
        if (call === "undoable" && key === "arguments") {
          visit(value[0], node);
          storing = true;
          visit(value.slice(1), node);
        } else visit(value, node);
      }
    storing = before;
    if (inner) depth--;
    caught.length -= known;
  }
  /** Whether a value can be what t() returns. */
  const translated = (node) =>
    node.type === "ConditionalExpression"
      ? translated(node.consequent) || translated(node.alternate)
      : node.type === "LogicalExpression"
        ? translated(node.left) || translated(node.right)
        : node.type === "CallExpression" &&
          node.callee.type === "Identifier" &&
          /^(t|plural)$/.test(node.callee.name) &&
          ours.has(node.callee.name);
  const marked = (node) => keys.has(textsOf(node.value).texts[0]?.text);
  visit(program.body);
  for (const x of marks)
    if (!seen.has(x))
      wrong.push({
        line: x.line,
        why: "the i18n comment belongs right before a list",
        text: "",
      });
  for (const node of loose)
    if (
      !keys.has(node.value) &&
      !counted.has(node.value) &&
      !left.some((x) => x.text === node.value)
    )
      later(node, "looks like a sentence", node.value);
  return { keys, wrong, left: left.sort((a, b) => a.line - b.line) };
}
const declares = (node, name) =>
  !!node &&
  ((node.type === "Identifier" && node.name === name) ||
    (node.type === "ObjectPattern" &&
      node.properties.some((p) => declares(p.value ?? p.argument, name))) ||
    (node.type === "ArrayPattern" &&
      node.elements.some((x) => declares(x, name))) ||
    (node.type === "AssignmentPattern" && declares(node.left, name)) ||
    (node.type === "RestElement" && declares(node.argument, name)));

/** Styles that find an element by what it says stop working in Greek. */
export const readStyles = (code) =>
  code.split("\n").flatMap((text, i) =>
    /\[(title|aria-label|placeholder|alt)[~|^$*]?=/.test(text)
      ? [
          {
            line: i + 1,
            why: "finds an element by its text",
            text: text.trim(),
          },
        ]
      : [],
  );

/** t("Open", {}, "state") has the key "Open##state", and shows "Open". */
const plain = (key) => key.replace(/##[^#]*$/, "");
const slots = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
const tags = (text) => (text.match(/<\/?\d\/?>/g) ?? []).sort().join("");
function nested(text) {
  const open = [];
  for (const [tag] of text.matchAll(/<\/?\d\/?>/g))
    if (tag.endsWith("/>")) continue;
    else if (tag[1] !== "/") open.push(tag[1]);
    else if (open.pop() !== tag[2]) return false;
  return !open.length;
}

/** Compares a language with the texts in the code. */
export function compare(keys, code, texts) {
  const problems = [],
    missing = [],
    known = new Set();
  const { pluralCategories: forms } = new Intl.PluralRules(
    code,
  ).resolvedOptions();
  function check(key, wanted, optional = [], tagged = wanted) {
    known.add(key);
    const text = texts[key];
    if (typeof text !== "string" || !text.trim()) return void missing.push(key);
    const have = new Set(slots(text)),
      want = new Set(slots(wanted));
    for (const x of have)
      if (!want.has(x))
        problems.push(`{${x}} is not in the English text: ${key}`);
    for (const x of want)
      if (!have.has(x) && !optional.includes(x))
        problems.push(`{${x}} is missing: ${key}`);
    if (tags(text) !== tags(tagged) || !nested(text))
      problems.push(`the tags differ: ${key}`);
  }
  for (const [key, use] of keys)
    if (!key.endsWith("|")) check(key, plain(key));
    else
      for (const form of forms)
        // "one scene" may leave out the number, as may "no scenes".
        check(
          key + form,
          use.one + use.other,
          form === "other" ? [] : ["n"],
          use.other,
        );
  const unused = Object.keys(texts).filter((key) => !known.has(key));
  return { problems, missing, unused };
}

const sorted = (o) =>
  Object.fromEntries(
    Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
const json = (value) => JSON.stringify(value, null, 2) + "\n";

function main(args) {
  const all = new Map(),
    left = {},
    failures = [];
  const files = [
    ...globSync("{src,shared,server}/**/*.{ts,tsx}"),
    ...beside,
  ].sort();
  const texts = Object.fromEntries(
    globSync(localeFiles)
      .sort()
      .map((file) => [
        basename(file, ".json"),
        JSON.parse(readFileSync(file, "utf8")),
      ]),
  );
  for (const file of files) {
    if (silent.includes(file)) continue;
    const found = read(file, readFileSync(file, "utf8"));
    for (const [key, use] of found.keys)
      if (!all.has(key)) all.set(key, use.line ? use : { line: use, file });
    if (found.left.length) left[file] = found.left;
    for (const x of found.wrong)
      failures.push(
        `${file}:${x.line} ${x.why}${x.text ? ": " + JSON.stringify(x.text) : ""}`,
      );
    for (const key of found.keys.keys()) all.get(key).file ??= file;
  }
  for (const [file, lists] of Object.entries(data)) {
    const content = JSON.parse(readFileSync(file, "utf8"));
    for (const name of lists)
      for (const text of Object.values(content[name]))
        all.set(text, { file, line: 1 });
  }
  for (const file of globSync("src/**/*.css")) {
    const found = readStyles(readFileSync(file, "utf8"));
    if (found.length) left[file] = found;
  }

  const option = (name) =>
    args.includes(name) ? (args[args.indexOf(name) + 1] ?? "") : undefined;
  if (option("--left") !== undefined) {
    const only = args.slice(args.indexOf("--left") + 1);
    for (const [file, list] of Object.entries(left))
      if (!only.length || only.some((x) => file.startsWith(x)))
        for (const x of list)
          console.log(`${file}:${x.line} ${x.why}: ${x.text}`);
    return;
  }
  const lacking = option("--missing");
  if (lacking !== undefined) {
    const { missing } = compare(all, lacking, texts[lacking] ?? {});
    const where = option("--from") ?? "";
    console.log(
      json(
        Object.fromEntries(
          missing
            .filter(
              (key) =>
                all.get(key.replace(/\|\w+$/, "|"))?.file.startsWith(where) ??
                all.get(key)?.file.startsWith(where),
            )
            .map((key) => [key, ""]),
        ),
      ),
    );
    return;
  }

  const allowed = JSON.parse(readFileSync(leftFile, "utf8"));
  const allow = args.includes("--allow"),
    write = allow || args.includes("--write");
  const next = {};
  for (const file of new Set([...Object.keys(allowed), ...Object.keys(left)])) {
    const now = left[file]?.length ?? 0,
      most = allow ? now : (allowed[file] ?? 0);
    if (now > most) {
      failures.push(
        `${file} has ${now} texts without t(), at most ${most} are allowed. See node ci/i18n.mjs --left ${file}`,
      );
      if (!most)
        for (const x of left[file])
          failures.push(`  line ${x.line} ${x.why}: ${x.text}`);
    } else if (now < most && !write)
      failures.push(
        `${file} has ${now} texts left instead of ${most}. Run node ci/i18n.mjs --write`,
      );
    if (Math.min(now, most)) next[file] = Math.min(now, most);
  }
  if (write) writeFileSync(leftFile, json(sorted(next)));

  for (const [code, language] of Object.entries(texts)) {
    const file = `src/locales/${code}.json`;
    const { problems, missing, unused } = compare(all, code, language);
    failures.push(...problems.map((x) => `${file}: ${x}`));
    if (write) {
      for (const key of unused) delete language[key];
      writeFileSync(file, json(sorted(language)));
    } else {
      failures.push(
        ...unused.map((x) => `${file}: no code uses ${JSON.stringify(x)}`),
      );
      if (json(language) !== json(sorted(language)))
        failures.push(`${file} isn't sorted. Run node ci/i18n.mjs --write`);
    }
    if (missing.length) {
      const list = missing.map((key) => `${file} lacks ${JSON.stringify(key)}`);
      // Greek is complete. Other languages may catch up later.
      if (code === "el") failures.push(...list);
      else
        console.warn(
          `${file} lacks ${missing.length} texts. They show in English.`,
        );
    }
  }
  const total = Object.values(next).reduce((n, x) => n + x, 0);
  if (failures.length) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
  } else
    console.log(
      `${all.size} texts in ${Object.keys(texts).length + 1} languages.` +
        (total
          ? ` ${total} still to convert in ${Object.keys(next).length} files.`
          : ""),
    );
}
if (import.meta.main) main(process.argv.slice(2));

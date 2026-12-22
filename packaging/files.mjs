// Follows the imports of the programs we ship, so that no package can miss a
// module that somebody added elsewhere. Used only while building and testing.
import { parseSync } from "vite";
import { existsSync, readFileSync } from "node:fs";
import { extname, posix } from "node:path";
import { isBuiltin } from "node:module";

const text = (node) =>
  node?.type === "Literal" && typeof node.value === "string"
    ? node.value
    : node?.type === "TemplateLiteral" && !node.expressions.length
      ? node.quasis[0].value.cooked
      : undefined;
const isMeta = (node, name) =>
  node?.type === "MemberExpression" &&
  node.object.type === "MetaProperty" &&
  node.property.name === name;
const isCall = (node, name) =>
  node?.type === "CallExpression" &&
  node.callee.type === "Identifier" &&
  node.callee.name === name;

/** Everything one source file loads, as written in its code. */
export function references(name, code) {
  const { program, errors } = parseSync(name, code);
  if (errors.length) throw Error(name + ": " + errors[0].message);
  const found = { modules: [], files: [], unknown: 0 };
  const load = (node) => {
    const target = text(node);
    if (target !== undefined) found.modules.push(target);
    // import(new URL("./x.mjs", import.meta.url).href) is read below.
    else if (!/new URL\(\s*["'`]/.test(code.slice(node.start, node.end)))
      found.unknown++;
  };
  (function visit(node) {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node.type !== "string") return;
    if (
      /^(Import|ExportNamed|ExportAll)Declaration$/.test(node.type) &&
      node.source &&
      // Node.js removes only declarations that are types as a whole.
      (node.importKind ?? node.exportKind) !== "type"
    )
      load(node.source);
    else if (node.type === "ImportExpression") load(node.source);
    else if (isCall(node, "require")) load(node.arguments[0]);
    else if (node.type === "CallExpression" && isMeta(node.callee, "resolve"))
      load(node.arguments[0]);
    else if (
      (node.type === "NewExpression" &&
        node.callee.name === "URL" &&
        isMeta(node.arguments[1], "url")) ||
      (isCall(node, "join") && node.arguments[0]?.name === "__dirname")
    ) {
      const at = node.type === "NewExpression" ? 0 : 1;
      const target = text(node.arguments[at]);
      if (target === undefined) found.unknown++;
      else found.files.push(target);
    }
    for (const value of Object.values(node))
      if (value && typeof value === "object") visit(value);
  })(program);
  return found;
}

/**
 * All files and npm packages that `entries` need. `known` maps a file whose
 * loads have no fixed name in the code to the files it loads. `without` lists
 * files that this distribution never reaches.
 */
export function follow(entries, known = {}, without = []) {
  const files = new Set(),
    packages = new Set();
  const queue = entries.map((name) => [name, "The package"]);
  for (const [name, from] of queue) {
    if (files.has(name) || without.includes(name)) continue;
    if (name.startsWith("../") || !existsSync(name))
      throw Error(from + " needs " + name + ", which is not in this folder.");
    files.add(name);
    if (!/\.[cm]?[jt]s$/.test(name)) continue;
    const found = references(name, readFileSync(name, "utf8"));
    if (found.unknown && !Object.hasOwn(known, name))
      throw Error(
        name +
          " loads a file whose name is only known when it runs. Write the" +
          " name in the code, or list what it loads in packaging/contents.mjs.",
      );
    for (const target of known[name] || []) queue.push([target, name]);
    const beside = (target) => posix.join(posix.dirname(name), target);
    for (const target of found.modules) {
      if (/^\.{1,2}\//.test(target)) queue.push([beside(target), name]);
      else if (!isBuiltin(target))
        packages.add(target.match(/^(?:@[^/]+\/)?[^/]+/)[0]);
    }
    // A folder has no extension. The build copies those by name.
    for (const target of found.files)
      if (extname(target)) queue.push([beside(target), name]);
  }
  return { files: [...files].sort(), packages: [...packages].sort() };
}

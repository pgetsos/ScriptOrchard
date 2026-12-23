import { cleanText } from "../doc.ts";

// Reads XML that comes from a stranger. Every sign is looked at once, so the
// time follows the size of the file. The parts of XML that let a small file
// become a huge one (DOCTYPE and entities) are refused.

export type Limits = {
  /** Elements in the whole file. */
  tags: number;
  /** Elements inside each other. */
  depth: number;
};
export type Handler = {
  open: (name: string, attributes: Map<string, string>) => void;
  text: (text: string) => void;
  close: (name: string) => void;
};
const damaged = () =>
  Error("This file is damaged, so it can’t be read. Export it again.");
const named = new Map([
  ["lt", "<"],
  ["gt", ">"],
  ["amp", "&"],
  ["quot", '"'],
  ["apos", "'"],
]);
/** The text with its character references replaced. */
function decode(text: string) {
  if (!text.includes("&")) return text;
  return text.replace(/&([^;&]{0,12})(;?)/g, (_all, name: string, end) => {
    const known = named.get(name);
    if (known && end) return known;
    const number = /^#(?:x([0-9a-f]+)|(\d+))$/i.exec(name);
    const code = number
      ? parseInt(number[1] ?? number[2], number[1] ? 16 : 10)
      : 0;
    if (!end || !code || code > 0x10ffff) throw damaged();
    return code >= 0xd800 && code < 0xe000
      ? "\ufffd"
      : String.fromCodePoint(code);
  });
}
/** A name without its prefix: programs choose the prefixes they like. */
const local = (name: string) => name.slice(name.indexOf(":") + 1);
const nameAt = /[^\s=<>"'/]+/y;
const attributeAt = /\s+([^\s=<>"'/]+)\s*=\s*(?:"([^<"]*)"|'([^<']*)')/y;
const endAt = /\s*(\/?)>/y;

/** Calls the handler for every element and text, from first to last. */
export function scanXml(source: string, limits: Limits, handler: Handler) {
  const xml = source.replace(/\r\n?/g, "\n");
  const open: string[] = [];
  let tags = 0,
    at = xml.startsWith("\ufeff") ? 1 : 0;
  const skip = (end: string) => {
    const next = xml.indexOf(end, at);
    if (next < 0) throw damaged();
    at = next + end.length;
    return next;
  };
  const read = (pattern: RegExp) => {
    pattern.lastIndex = at;
    const found = pattern.exec(xml);
    if (found) at = pattern.lastIndex;
    return found;
  };
  while (at < xml.length) {
    const next = xml.indexOf("<", at);
    const text = xml.slice(at, next < 0 ? xml.length : next);
    if (open.length) {
      if (text) handler.text(decode(text));
    } else if (text.trim()) throw damaged();
    if (next < 0) break;
    at = next;
    if (xml.startsWith("<!--", at)) {
      at += 4;
      skip("-->");
    } else if (xml.startsWith("<![CDATA[", at)) {
      if (!open.length) throw damaged();
      const from = (at += 9);
      handler.text(xml.slice(from, skip("]]>")));
    } else if (xml.startsWith("<?", at)) skip("?>");
    else if (xml.startsWith("<!", at))
      throw Error(
        "This file defines XML rules of its own, which no translation program does. It was not read.",
      );
    else if (xml[at + 1] === "/") {
      at += 2;
      const name = read(nameAt)?.[0];
      if (!name || name !== open.pop() || read(endAt)?.[1] !== "")
        throw damaged();
      handler.close(local(name));
    } else {
      at++;
      const name = read(nameAt)?.[0];
      if (!name || (!open.length && tags)) throw damaged();
      if (++tags > limits.tags)
        throw Error(
          "This file has more parts than can be read at once. Split it and import the parts.",
        );
      const attributes = new Map<string, string>();
      for (let found; (found = read(attributeAt));) {
        if (attributes.has(found[1])) throw damaged();
        const value = (found[2] ?? found[3]).replace(/[\n\t]/g, " ");
        attributes.set(found[1], decode(value));
      }
      const end = read(endAt);
      if (!end) throw damaged();
      handler.open(local(name), attributes);
      if (end[1]) handler.close(local(name));
      else if (open.push(name) > limits.depth)
        throw Error("This file is nested too deeply to be read.");
    }
  }
  if (open.length || !tags) throw damaged();
}

export type Tag = {
  name: string;
  attributes: Map<string, string>;
  children: (Tag | string)[];
};
/** The whole file as a tree, for files that aren't mostly cells. */
export function parseXml(source: string, limits: Limits): Tag {
  const top: Tag = { name: "", attributes: new Map(), children: [] };
  const path = [top];
  scanXml(source, limits, {
    open(name, attributes) {
      const tag = { name, attributes, children: [] };
      path.at(-1)!.children.push(tag);
      path.push(tag);
    },
    text: (text) => void path.at(-1)!.children.push(text),
    close: () => void path.pop(),
  });
  return top.children[0] as Tag;
}
export const isTag = (node: Tag | string): node is Tag =>
  typeof node !== "string";
export const childrenOf = (tag: Tag, name: string) =>
  tag.children.filter((x): x is Tag => isTag(x) && x.name === name);
export const childOf = (tag: Tag, name: string) => childrenOf(tag, name)[0];
/** All text inside, in order. The depth is limited, so this may recurse. */
export const textOf = (node: Tag | string): string =>
  isTag(node) ? node.children.map(textOf).join("") : node;

export const cdata = (text: string) =>
  cleanText(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\r", "&#13;");
/** Text for an attribute in double quotes. Line breaks stay line breaks. */
export const attr = (text: string) =>
  cdata(text)
    .replaceAll('"', "&quot;")
    .replaceAll("\n", "&#10;")
    .replaceAll("\t", "&#9;");

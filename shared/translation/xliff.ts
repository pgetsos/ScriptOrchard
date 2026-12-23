import type { Incoming } from "../localization.ts";
import { signs, hasRules } from "./placeholders.ts";
import type { Options } from "./files.ts";
import {
  notesOf,
  olderSource,
  plain,
  statusOf,
  type Status,
  type Unit,
} from "./units.ts";
import {
  attr,
  cdata,
  childOf,
  childrenOf,
  isTag,
  parseXml,
  textOf,
  type Tag,
} from "./xml.ts";

// Ids in XLIFF 2 may only hold a few signs. The others are written as their
// number between underscores, so every id can be read back.
const token = (id: string) =>
  id.replace(
    /[^A-Za-z0-9.-]/gu,
    (c) => "_" + c.codePointAt(0)!.toString(16) + "_",
  );
const fromToken = (name: string) =>
  name.replace(/_([0-9a-f]{1,6})_/g, (all, hex: string) => {
    const code = parseInt(hex, 16);
    return code > 0x10ffff ? all : String.fromCodePoint(code);
  });

/** Text with each variable in an element of its own, so tools protect it. */
function marked(text: string, wrap: (sign: string, n: number) => string) {
  const clean = plain(text);
  // Translators have to write inside plural rules. The import checks them.
  if (hasRules(clean)) return { xml: cdata(clean), signs: [] };
  const found = signs(clean);
  let xml = "",
    at = 0;
  found.forEach((sign, i) => {
    xml += cdata(clean.slice(at, sign.at)) + wrap(sign.text, i + 1);
    at = sign.at + sign.text.length;
  });
  return { xml: xml + cdata(clean.slice(at)), signs: found.map((s) => s.text) };
}
/** The number of a sign in the source text, so both sides use the same one. */
function numbers(source: string[]) {
  const left = new Map<string, number[]>();
  for (let i = source.length; i; i--) {
    const list = left.get(source[i - 1]);
    if (list) list.push(i);
    else left.set(source[i - 1], [i]);
  }
  let extra = source.length;
  return (sign: string) => left.get(sign)?.pop() ?? ++extra;
}
function byConversation(units: Unit[]) {
  const groups = new Map<string, Unit[]>();
  for (const unit of units) {
    const name =
      unit.kind === "Speaker" ? "Speaker names" : "Start: " + unit.conversation;
    const list = groups.get(name);
    if (list) list.push(unit);
    else groups.set(name, [unit]);
  }
  return [...groups];
}
const state12 = {
  missing: "needs-translation",
  review: "translated",
  final: "final",
} satisfies Record<Status, string>;
const state20 = {
  missing: "initial",
  review: "translated",
  final: "final",
} satisfies Record<Status, string>;
const advice =
  "Keep variables such as {name} and formatting such as [b]. In plural rules translate only the text inside the inner braces.";

export function writeXliff12(units: Unit[], options: Options) {
  const language = options.languages[0];
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">',
    `<file original="game.json" datatype="plaintext" source-language="${attr(options.source)}" target-language="${attr(language)}">`,
    `<header><note>${cdata(options.title)}</note><note>${cdata(advice)}</note></header>`,
    "<body>",
  ];
  byConversation(units).forEach(([name, list], g) => {
    out.push(`<group id="g${g + 1}" resname="${attr(name)}">`);
    for (const unit of list) {
      const { item } = unit,
        status = statusOf(item, language),
        older = olderSource(item, language);
      const wrap = (sign: string, n: number) =>
        `<ph id="${n}">${cdata(sign)}</ph>`;
      const source = marked(item.text, wrap),
        number = numbers(source.signs);
      const target =
        status === "missing"
          ? ""
          : marked(item.translations[language], (sign) =>
              wrap(sign, number(sign)),
            ).xml;
      out.push(
        `<trans-unit id="${token(unit.id)}" resname="${attr(unit.id)}" xml:space="preserve"` +
          (options.limit
            ? ` maxwidth="${options.limit}" size-unit="char"`
            : "") +
          (status === "final" ? ' approved="yes"' : "") +
          ">",
        `<source>${source.xml}</source>`,
        `<target state="${older === undefined ? state12[status] : "needs-review-translation"}">${target}</target>`,
        ...notesOf(unit).map((note) => `<note>${cdata(note)}</note>`),
        ...(older === undefined
          ? []
          : [`<note>${cdata("Translated from: " + plain(older))}</note>`]),
        "</trans-unit>",
      );
    }
    out.push("</group>");
  });
  return [...out, "</body>", "</file>", "</xliff>", ""].join("\n");
}

export function writeXliff20(units: Unit[], options: Options) {
  const language = options.languages[0];
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<xliff version="2.0" xmlns="urn:oasis:names:tc:xliff:document:2.0"' +
      (options.limit
        ? ' xmlns:slr="urn:oasis:names:tc:xliff:sizerestriction:2.0"'
        : "") +
      ` srcLang="${attr(options.source)}" trgLang="${attr(language)}">`,
    '<file id="game" original="game.json">',
    ...(options.limit
      ? ['<slr:profiles generalProfile="xliff:codepoints"/>']
      : []),
    `<notes><note>${cdata(options.title)}</note><note>${cdata(advice)}</note></notes>`,
  ];
  byConversation(units).forEach(([name, list], g) => {
    out.push(`<group id="g${g + 1}" name="${attr(name)}">`);
    for (const unit of list) {
      const { item } = unit,
        status = statusOf(item, language),
        older = olderSource(item, language);
      const data: string[] = [];
      const wrap = (sign: string, n: number) => {
        data[n] = sign;
        return `<ph id="${n}" dataRef="d${n}" equiv="${attr(sign)}" disp="${attr(sign)}" canDelete="no"/>`;
      };
      const source = marked(item.text, wrap),
        number = numbers(source.signs);
      const target =
        status === "missing"
          ? ""
          : marked(item.translations[language], (sign) =>
              wrap(sign, number(sign)),
            ).xml;
      const notes = [
        ...notesOf(unit),
        ...(older === undefined ? [] : ["Translated from: " + plain(older)]),
      ];
      out.push(
        `<unit id="${token(unit.id)}" name="${attr(unit.id)}" xml:space="preserve"` +
          (options.limit ? ` slr:sizeRestriction="0,${options.limit}"` : "") +
          ">",
        `<notes>${notes.map((note) => `<note>${cdata(note)}</note>`).join("")}</notes>`,
        ...(data.length
          ? [
              "<originalData>" +
                data
                  .map((sign, n) => `<data id="d${n}">${cdata(sign)}</data>`)
                  .join("") +
                "</originalData>",
            ]
          : []),
        `<segment state="${older === undefined ? state20[status] : "initial"}"` +
          // Says that the text is there but somebody has to look at it.
          (older === undefined ? "" : ' subState="orchard:source-changed"') +
          `><source>${source.xml}</source>` +
          (target ? `<target>${target}</target>` : "") +
          "</segment>",
        "</unit>",
      );
    }
    out.push("</group>");
  });
  return [...out, "</file>", "</xliff>", ""].join("\n");
}

const limits = { tags: 2_000_000, depth: 60 };
/** Every element with this name, in order, at any depth. */
function all(root: Tag, name: string) {
  const found: Tag[] = [];
  const visit = (tag: Tag) => {
    for (const child of tag.children)
      if (isTag(child)) {
        if (child.name === name) found.push(child);
        else visit(child);
      }
  };
  visit(root);
  return found;
}
/** The text of a source or target, with variables back in their place. */
function read(tag: Tag, codes: (tag: Tag) => string | undefined): string {
  return tag.children
    .map((node) => {
      if (!isTag(node)) return node;
      if (node.name === "cp") {
        const code = parseInt(node.attributes.get("hex") ?? "", 16);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
      }
      const code = codes(node);
      return code ?? read(node, codes);
    })
    .join("");
}
const untouched = new Set(["new", "needs-translation", "initial"]);

export function readXliff(text: string): Incoming {
  const root = parseXml(text, limits);
  if (root.name !== "xliff") throw Error("This is not an XLIFF file.");
  const version = root.attributes.get("version") ?? "";
  if (!/^[12]\./.test(version))
    throw Error("This version of XLIFF is not known. Use XLIFF 1.2 or 2.0.");
  const rows: Incoming["rows"] = [],
    languages = new Set<string>(),
    notes: string[] = [];
  let empty = 0;
  const two = version.startsWith("2");
  const files = childrenOf(root, "file");
  for (const file of files) {
    const language =
      (two ? root : file).attributes.get(two ? "trgLang" : "target-language") ??
      "";
    if (!language)
      throw Error(
        "The file does not say which language it is translated into.",
      );
    languages.add(language);
    for (const unit of all(file, two ? "unit" : "trans-unit")) {
      const id = fromToken(unit.attributes.get("id") ?? "");
      if (!id) continue;
      const parts = two
        ? unit.children.filter(
            (x): x is Tag =>
              isTag(x) && (x.name === "segment" || x.name === "ignorable"),
          )
        : [unit];
      const data = childOf(unit, "originalData");
      const original = new Map(
        (data ? childrenOf(data, "data") : []).map((d) => [
          d.attributes.get("id"),
          textOf(d),
        ]),
      );
      // What each number stands for, for programs that keep only the number.
      const signOf = new Map<string, string>();
      const codes = (tag: Tag) => {
        const number = tag.attributes.get("id") ?? "";
        if (tag.name !== "ph" && tag.name !== "x") return;
        const sign =
          original.get(tag.attributes.get("dataRef")) ??
          (textOf(tag) ||
            tag.attributes.get("equiv") ||
            tag.attributes.get("equiv-text") ||
            signOf.get(number) ||
            "");
        if (number && !signOf.has(number)) signOf.set(number, sign);
        return sign;
      };
      const source = parts
        .map((part) => {
          const tag = childOf(part, "source");
          return tag ? read(tag, codes) : "";
        })
        .join("");
      const targets = parts.map((part, at) => {
        const tag = childOf(part, "target");
        const state = (two ? part : (tag ?? part)).attributes.get("state");
        const order = Number(tag?.attributes.get("order")) || at + 1;
        const from = childOf(part, "source"),
          original = from ? read(from, codes) : "";
        // Signs between two segments need no translation of their own.
        const loose = part.name === "ignorable";
        const text = tag ? read(tag, codes) : loose ? original : "";
        // Some programs start with a copy of the source text.
        const copied = untouched.has(state ?? "") && text === original;
        return { order, text, open: !loose && (!text || copied) };
      });
      if (!targets.length || targets.some((t) => t.open)) {
        empty++;
        continue;
      }
      const limit = Number(
        two
          ? [...unit.attributes]
              .find(([name]) => name.endsWith("sizeRestriction"))?.[1]
              .split(",")
              .at(-1)
          : unit.attributes.get("size-unit") === "char" &&
              unit.attributes.get("maxwidth"),
      );
      rows.push({
        id,
        source,
        texts: new Map([
          [
            language,
            targets
              .toSorted((a, b) => a.order - b.order)
              .map((t) => t.text)
              .join(""),
          ],
        ]),
        ...(limit > 0 ? { limit } : {}),
      });
    }
  }
  if (!files.length) throw Error("This XLIFF file is empty.");
  if (empty)
    notes.push(
      empty === 1
        ? "1 text is not translated yet, or marked as new."
        : empty + " texts are not translated yet, or marked as new.",
    );
  return { languages: [...languages], rows, notes };
}

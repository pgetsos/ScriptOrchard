import type { Incoming } from "../localization.ts";
import type { Options } from "./files.ts";
import { signs, hasRules } from "./placeholders.ts";
import { notesOf, olderSource, plain, statusOf, type Unit } from "./units.ts";
import {
  english,
  message,
  problem,
  type Message,
  type Say,
} from "../message.ts";

const names: Record<string, string> = {
  "\\": "\\\\",
  '"': '\\"',
  "\n": "\\n",
  "\t": "\\t",
};
const quote = (text: string) =>
  '"' + text.replace(/[\\"\n\t]/g, (c) => names[c]) + '"';
/** A text in quotes. Several lines get a row each, as translators expect. */
function field(name: string, text: string) {
  const lines = plain(text).split(/(?<=\n)/);
  return lines.length < 2
    ? name + " " + quote(lines[0])
    : [name + ' ""', ...lines.map(quote)].join("\n");
}
const comment = (sign: string, text: string) =>
  "#" + sign + " " + plain(text).replace(/\s+/g, " ").trim();

export function writePo(units: Unit[], options: Options) {
  const language = options.languages[0];
  const header = [
    ["Project-Id-Version", options.title],
    ["MIME-Version", "1.0"],
    ["Content-Type", "text/plain; charset=UTF-8"],
    ["Content-Transfer-Encoding", "8bit"],
    ["Language", language.replaceAll("-", "_")],
    ["X-Source-Language", options.source],
    ["X-Generator", "Script Orchard"],
  ];
  const out = [
    "# Keep variables such as {name} and formatting such as [b].",
    "# In plural rules translate only the text inside the inner braces.",
    'msgid ""',
    'msgstr ""',
    ...header.map(([name, value]) =>
      quote(name + ": " + plain(value).replace(/\s+/g, " ").trim() + "\n"),
    ),
    "",
  ];
  for (const unit of units) {
    const { item } = unit,
      older = olderSource(item, language);
    const keep = hasRules(item.text)
      ? "Plural rule: keep its words and braces"
      : signs(item.text).length
        ? "Keep: " + [...new Set(signs(item.text).map((s) => s.text))].join(" ")
        : "";
    // gettext skips fuzzy entries until a person has looked at them.
    const flags = [
      ...(older === undefined ? [] : ["fuzzy"]),
      ...(options.limit ? ["max-length:" + options.limit] : []),
    ];
    out.push(
      ...[...notesOf(unit), ...(keep ? [keep] : [])].map((note) =>
        comment(".", note),
      ),
      ...(flags.length ? ["#, " + flags.join(", ")] : []),
      ...(older === undefined
        ? []
        : field("msgid", older)
            .split("\n")
            .map((row) => "#| " + row)),
      field("msgctxt", unit.id),
      field("msgid", item.text),
      field(
        "msgstr",
        statusOf(item, language) === "missing"
          ? ""
          : item.translations[language],
      ),
      "",
    );
  }
  return out.join("\n");
}

const escapes: Record<string, string> = {
  n: "\n",
  t: "\t",
  r: "\r",
  a: "\x07",
  b: "\b",
  f: "\f",
  v: "\v",
};
/** The text between quotes, or nothing if the quotes don't match. */
function unquote(row: string) {
  const text = row.trim();
  if (text.length < 2 || text[0] !== '"' || !text.endsWith('"')) return;
  let out = "",
    from = 1;
  const end = text.length - 1;
  for (let i = 1; i < end; i++) {
    if (text[i] === '"') return;
    if (text[i] !== "\\") continue;
    if (i + 1 >= end) return;
    out += text.slice(from, i);
    const number = /^(?:x([0-9a-fA-F]{1,2})|([0-7]{1,3}))/.exec(
      text.slice(i + 1, Math.min(end, i + 5)),
    );
    if (number) {
      out += String.fromCharCode(
        parseInt(number[1] ?? number[2], number[1] ? 16 : 8),
      );
      i += number[0].length;
    } else {
      out += escapes[text[i + 1]] ?? text[i + 1];
      i++;
    }
    from = i + 1;
  }
  return out + text.slice(from, end);
}
type Entry = {
  fuzzy: boolean;
  limit?: number;
  fields: Map<string, string[]>;
};
/** Reads a gettext file. `language` is used if the file names none. */
export function readPo(
  text: string,
  language: string,
  say: Say = english,
): Incoming {
  const rows: Incoming["rows"] = [];
  let header = "",
    entry: Entry | undefined,
    current: string[] | undefined,
    comments = true,
    fuzzy = 0,
    empty = 0,
    plurals = 0,
    contexts = 0;
  const fresh = (): Entry => ({ fuzzy: false, fields: new Map() });
  function finish() {
    if (!entry?.fields.has("msgid")) return;
    const value = (name: string) => entry!.fields.get(name)?.join("");
    const id = value("msgctxt"),
      source = value("msgid")!,
      target = value("msgstr") ?? value("msgstr[0]") ?? "";
    if (id === undefined) {
      if (!source) header = target;
      else contexts++;
    } else if (entry.fields.has("msgid_plural")) plurals++;
    else if (!target) empty++;
    else if (entry.fuzzy) fuzzy++;
    else
      rows.push({
        id,
        source,
        texts: new Map([["", target]]),
        ...(entry.limit ? { limit: entry.limit } : {}),
      });
  }
  let n = 0;
  for (const raw of text.replace(/^\ufeff/, "").split(/\r\n?|\n/)) {
    n++;
    const row = raw.trim();
    const broken = () =>
      problem("Row {n} of this file is damaged. Export the file again.", {
        n: String(n),
      });
    if (!row) continue;
    if (row.startsWith("#")) {
      // A comment after a text belongs to the next entry.
      if (!comments || !entry) {
        finish();
        entry = fresh();
        comments = true;
      }
      if (row.startsWith("#,"))
        for (const flag of row.slice(2).split(",")) {
          if (flag.trim() === "fuzzy") entry.fuzzy = true;
          const limit = /^max-length:(\d{1,6})$/.exec(flag.trim());
          if (limit) entry.limit = Number(limit[1]);
        }
      continue;
    }
    if (row.startsWith('"')) {
      const part = unquote(row);
      if (part === undefined || !current) throw broken();
      current.push(part);
      continue;
    }
    const found =
      /^(msgctxt|msgid_plural|msgid|msgstr(?:\[\d{1,2}\])?)\s*(".*)$/.exec(row);
    const part = found && unquote(found[2]);
    if (!found || part == null) throw broken();
    const name = found[1];
    if (
      !entry ||
      (!comments &&
        (name === "msgctxt" || (name === "msgid" && entry.fields.has("msgid"))))
    ) {
      finish();
      entry = fresh();
    }
    comments = false;
    if (entry.fields.has(name)) throw broken();
    entry.fields.set(name, (current = [part]));
  }
  finish();
  if (!rows.length && !fuzzy && !empty)
    throw Error(
      "No text of this game is in the file. Start from an exported PO file.",
    );
  const named = /^Language:[ \t]*([^\s]{1,40})/im.exec(header)?.[1];
  const code = named || language;
  if (!code)
    throw Error("The file does not say which language it is translated into.");
  const counted = (note: Message) => (note.values.n ? [say(note)] : []);
  return {
    languages: [code],
    rows: rows.map((r) => ({
      ...r,
      texts: new Map([[code, r.texts.get("")!]]),
    })),
    notes: [
      ...(named
        ? []
        : [
            say(
              message("The file names no language. {code} is used.", { code }),
            ),
          ]),
      ...counted(
        message(
          {
            one: "{n} text is not translated yet.",
            other: "{n} texts are not translated yet.",
          },
          { n: empty },
        ),
      ),
      ...counted(
        message(
          {
            one: "{n} text is marked as fuzzy and was left out. Check it and remove the mark.",
            other:
              "{n} texts are marked as fuzzy and were left out. Check them and remove the mark.",
          },
          { n: fuzzy },
        ),
      ),
      ...counted(
        message(
          {
            one: "{n} text has no line ID (msgctxt) and was left out.",
            other: "{n} texts have no line ID (msgctxt) and were left out.",
          },
          { n: contexts },
        ),
      ),
      ...counted(
        message(
          {
            one: "{n} text with gettext plural forms was left out.",
            other: "{n} texts with gettext plural forms were left out.",
          },
          { n: plurals },
        ),
      ),
    ],
  };
}

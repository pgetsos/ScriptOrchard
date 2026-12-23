import { decodeText, encodings } from "../encodings.ts";
import { isZip } from "../archive.ts";
import { fromCsv, type Incoming } from "../localization.ts";
import { english, message, type Message, type Say } from "../message.ts";
import type { Game } from "../model.ts";
import { readPo, writePo } from "./po.ts";
import { plain, units, unitLabel, type Unit } from "./units.ts";
import { readXliff, writeXliff12, writeXliff20 } from "./xliff.ts";
import { longestCell, readXlsx, writeXlsx } from "./xlsx.ts";

export type Options = {
  title: string;
  /** The language the story is written in. */
  source: string;
  /** One language, or several for a table. */
  languages: string[];
  /** The longest translation, in characters. */
  limit?: number;
};
export const translationFormats = {
  xliff20: { name: "XLIFF 2.0", extension: "xlf", table: false },
  xliff12: { name: "XLIFF 1.2", extension: "xliff", table: false },
  po: { name: "gettext PO", extension: "po", table: false },
  xlsx: { name: "Excel", extension: "xlsx", table: true },
} as const;
export type TranslationFormat = keyof typeof translationFormats;

/** What a file leaves out or changes, by name, before somebody makes it. */
export function lossesOf(
  list: Unit[],
  format: TranslationFormat,
  options: Options,
  say: Say = english,
) {
  const losses: { reason: string; items: string[] }[] = [];
  const add = (reason: Message, found: Unit[]) => {
    if (found.length)
      losses.push({
        reason: say(reason),
        items: found.map((unit) => unitLabel(unit, say)),
      });
  };
  const texts = (unit: Unit) => [
    unit.item.text,
    ...options.languages.map((code) => unit.item.translations[code] ?? ""),
  ];
  add(
    message("Left out, because there is no text to translate"),
    list.filter((u) => !u.item.text.trim()),
  );
  add(
    message("Control characters are removed from"),
    list.filter((u) =>
      texts(u).some(
        (t) => plain(t) !== t.replace(/\r\n?|[\u2028\u2029]/g, "\n"),
      ),
    ),
  );
  if (format === "xlsx")
    add(
      message("Left out, because an Excel cell holds up to {n} characters", {
        n: longestCell,
      }),
      list.filter((u) => tooLong(u, options)),
    );
  return losses;
}
const tooLong = ({ item }: Unit, { languages }: Options) =>
  [item.text, ...languages.map((code) => item.translations[code] ?? "")].some(
    (text) => text.length > longestCell,
  );

export function writeTranslations(
  g: Game,
  format: TranslationFormat,
  options: Options,
  scene?: (id: string) => string,
): Uint8Array<ArrayBuffer> {
  const list = units(g, scene).filter((u) => u.item.text.trim());
  if (format === "xlsx")
    return new Uint8Array(
      writeXlsx(
        list.filter((u) => !tooLong(u, options)),
        options,
      ),
    );
  const write = { xliff12: writeXliff12, xliff20: writeXliff20, po: writePo };
  return new TextEncoder().encode(write[format](list, options));
}

export const largestFile = 32 * 1024 * 1024;
export const translationFiles = ".csv,.tsv,.txt,.xlsx,.xlf,.xliff,.po";
/**
 * Reads a file from a translator. Its content decides what it is, as names
 * change on the way. `language` is for files that don't name one.
 */
export function readTranslations(
  bytes: Uint8Array,
  language: string,
  say: Say = english,
): Incoming {
  if (bytes.length > largestFile) throw Error("Choose a file under 32 MiB.");
  if (isZip(bytes)) return readXlsx(bytes);
  // The first letters of an old Excel file, also of one with a password.
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf)
    throw Error(
      "This is an old or protected Excel file. Save it as an Excel workbook (.xlsx) without a password.",
    );
  const start = new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
  const said =
    /^<\?xml[^>]{0,200}?encoding=["']([\w.:-]{1,40})["']/.exec(start)?.[1] ??
    /^"Content-Type:[^"\n]{0,80}charset=([\w.:-]{1,40})/im.exec(start)?.[1];
  const found = decodeText(bytes);
  if (!found?.text.trim())
    throw Error("There is no text in this file that can be read.");
  let { text, encoding } = found;
  if (encoding && said)
    try {
      text = new TextDecoder(said).decode(bytes);
      encoding = undefined;
    } catch {
      // An encoding nobody knows. The guess is as good as any.
    }
  const file = /^\ufeff?\s*<(?:\?xml|xliff|!--|!DOCTYPE)/i.test(text)
    ? readXliff(text)
    : /^\s*msgid[ \t]*"/m.test(text)
      ? readPo(text, language, say)
      : fromCsv(text);
  const notes = [...(file.notes ?? [])];
  if (encoding)
    notes.unshift(
      say(
        message(
          "The file does not say how its letters are stored. It was read as {encoding}. If letters look wrong, save it as UTF-8 and import it again.",
          { encoding: encodings[encoding] },
        ),
      ),
    );
  if (found.damaged)
    notes.unshift(
      say(
        message(
          {
            one: "{n} letter is damaged and shows as �.",
            other: "{n} letters are damaged and show as �.",
          },
          { n: found.damaged },
        ),
      ),
    );
  return { ...file, notes };
}

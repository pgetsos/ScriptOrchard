import { strToU8, zipSync } from "fflate";
import type { Random } from "./random.ts";

/** Signs that mean something in one of the formats, and other scripts. */
export const signs = [
  ..."\\\"'`&<>{}[]()%$#@=+-*/|~^_:;,.!?0aZ \t\n",
  "Γειά",
  "ώ",
  "مرحبا",
  "\u200f",
  "日本語",
  "🎉",
  "👩‍👩‍👧",
  "𝄞",
  "e\u0301",
  "\u00a0",
  "->",
  "<-",
  "=>",
  "//",
  "/*",
  "*/",
  "]]",
  "[[",
  "]]>",
  "<!--",
  "<<",
  ">>",
  "::",
  "&amp;",
  "&#10;",
  "_x0041_",
  "\\n",
  "TODO:",
  "- ",
  "* ",
  "+ ",
  "=== ",
  "--- ",
  "#line:",
  "~ ",
  "<br>",
  "msgid",
];
export const nasty = (r: Random, most = 8) =>
  Array.from({ length: 1 + r.below(most) }, () => r.pick(signs)).join("");

/** A workbook made of raw XML, as other programs could write it. */
export function workbook(
  rows: string,
  { shared = "", extra = {} }: { shared?: string; extra?: object } = {},
) {
  const files: Record<string, string> = {
    "xl/workbook.xml":
      '<workbook xmlns:r="r"><sheets><sheet name="S" sheetId="1" r:id="rId3"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels":
      '<Relationships><Relationship Id="rId3" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${rows}</sheetData></worksheet>`,
    ...(shared ? { "xl/sharedStrings.xml": "<sst>" + shared + "</sst>" } : {}),
    ...extra,
  };
  return zipSync(
    Object.fromEntries(
      Object.entries(files).map(([name, text]) => [name, strToU8(text)]),
    ),
  );
}
export const row = (...cells: string[]) =>
  "<row>" +
  cells.map((text) => `<c t="inlineStr"><is><t>${text}</t></is></c>`).join("") +
  "</row>";
/** Fails if the work takes far longer than a file of this size may. */
export function within(ms: number, name: string, work: () => void) {
  const from = performance.now();
  work();
  const took = performance.now() - from;
  if (took > ms) throw Error(`${name} took ${Math.round(took)} ms`);
}

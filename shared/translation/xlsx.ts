import { strFromU8, strToU8, zipSync } from "fflate";
import { unzip } from "../archive.ts";
import { plainCell } from "../csv.ts";
import { fromTable, type Incoming } from "../localization.ts";
import type { Options } from "./files.ts";
import { notesOf, plain, type Unit } from "./units.ts";
import { attr, cdata, scanXml } from "./xml.ts";

// Excel files with text only. Every cell has the format "Text", so what
// somebody types into it stays text too, also after an equals sign.

/** What one cell of Excel can hold. */
export const longestCell = 32_767;
const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
  relations =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  packages = "http://schemas.openxmlformats.org/package/2006",
  head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
/** Excel reads "_x0041_" as "A". */
const cellText = (text: string) =>
  cdata(plain(text).replace(/_(?=x[0-9A-Fa-f]{4}_)/g, "_x005F_"));

function columnName(at: number): string {
  const rest = Math.floor(at / 26);
  return (
    (rest ? columnName(rest - 1) : "") + String.fromCharCode(65 + (at % 26))
  );
}
function sheet(rows: string[][], widths: number[]) {
  const out = [
    head,
    `<worksheet xmlns="${main}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>`,
    ...widths.map(
      (width, i) =>
        `<col min="${i + 1}" max="${i + 1}" width="${width}" style="1" customWidth="1"/>`,
    ),
    "</cols><sheetData>",
  ];
  rows.forEach((row, r) => {
    out.push(`<row r="${r + 1}">`);
    row.forEach((text, c) => {
      if (text)
        out.push(
          `<c r="${columnName(c)}${r + 1}" s="${r ? 1 : 2}" t="inlineStr"><is><t xml:space="preserve">${cellText(text)}</t></is></c>`,
        );
    });
    out.push("</row>");
  });
  out.push("</sheetData></worksheet>");
  return out.join("");
}
const font = '<name val="Calibri"/><family val="2"/>';
const styles =
  head +
  `<styleSheet xmlns="${main}"><fonts count="2"><font><sz val="11"/>${font}</font><font><b/><sz val="11"/>${font}</font></fonts>` +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  [0, 1]
    .map(
      (bold) =>
        `<xf numFmtId="49" fontId="${bold}" fillId="0" borderId="0" xfId="0" quotePrefix="1" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>`,
    )
    .join("") +
  '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

export function writeXlsx(units: Unit[], { languages, limit }: Options) {
  const rows = [
    ["id", "kind", "speaker", "source", ...languages, "notes", "limit"],
    ...units.map((unit) => [
      unit.id,
      unit.kind,
      unit.kind === "Speaker" ? "" : unit.speaker || "Narration",
      unit.item.text,
      ...languages.map((code) => unit.item.translations[code] ?? ""),
      notesOf(unit).join("\n"),
      limit ? String(limit) : "",
    ]),
  ];
  const widths = [14, 10, 16, 50, ...languages.map(() => 50), 40, 8];
  const part = (name: string, type: string) =>
    `<Override PartName="${name}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${type}+xml"/>`;
  const link = (id: string, type: string, target: string) =>
    `<Relationship Id="${id}" Type="${relations}/${type}" Target="${target}"/>`;
  const files: Record<string, string> = {
    "[Content_Types].xml":
      head +
      `<Types xmlns="${packages}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
      part("/xl/workbook.xml", "sheet.main") +
      part("/xl/worksheets/sheet1.xml", "worksheet") +
      part("/xl/styles.xml", "styles") +
      "</Types>",
    "_rels/.rels":
      head +
      `<Relationships xmlns="${packages}/relationships">${link("rId1", "officeDocument", "xl/workbook.xml")}</Relationships>`,
    "xl/workbook.xml":
      head +
      `<workbook xmlns="${main}" xmlns:r="${relations}"><sheets><sheet name="${attr("Translations")}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels":
      head +
      `<Relationships xmlns="${packages}/relationships">${link("rId1", "worksheet", "worksheets/sheet1.xml")}${link("rId2", "styles", "styles.xml")}</Relationships>`,
    "xl/styles.xml": styles,
    "xl/worksheets/sheet1.xml": sheet(rows, widths),
  };
  return zipSync(
    Object.fromEntries(
      Object.entries(files).map(([name, text]) => [name, strToU8(text)]),
    ),
  );
}

const limits = { tags: 6_000_000, depth: 60 };
const mostText = 64 * 1024 * 1024,
  mostRows = 200_000,
  mostColumns = 1_000,
  // Empty cells before a filled one count too, as they take up space.
  mostCells = 10_000_000;
const unescape = (text: string) =>
  text.includes("_x")
    ? text.replace(/_x([0-9A-Fa-f]{4})_/g, (_all, hex: string) =>
        String.fromCharCode(parseInt(hex, 16)),
      )
    : text;

/** Texts that cells refer to by number. Notes on reading are left out. */
function readShared(xml: string) {
  const list: string[] = [];
  let text = "",
    inside = false,
    aside = 0;
  scanXml(xml, limits, {
    open(name) {
      if (name === "si") text = "";
      else if (name === "rPh") aside++;
      else if (name === "t") inside = !aside;
    },
    text(part) {
      if (inside) text += part;
    },
    close(name) {
      if (name === "si") list.push(unescape(text));
      else if (name === "rPh") aside--;
      else if (name === "t") inside = false;
    },
  });
  return list;
}
type Problems = {
  formulas: number;
  errors: number;
  /** How many numbers each column has. */
  numbers: Map<number, number>;
};
/** The rows of a sheet. Formulas are never followed, only counted. */
function readSheet(xml: string, shared: string[], problems: Problems) {
  const rows: string[][] = [];
  let row: string[] = [],
    column = -1,
    type = "",
    text = "",
    formula = false,
    reading = false,
    aside = 0,
    total = 0,
    cells = 0;
  scanXml(xml, limits, {
    open(name, attributes) {
      if (name === "row") {
        row = [];
        column = -1;
        if (rows.length >= mostRows)
          throw Error("This sheet has more than 200,000 rows. Split it.");
      } else if (name === "c") {
        const letters = /^[A-Z]{1,3}/.exec(attributes.get("r") ?? "")?.[0];
        column = letters
          ? [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1
          : column + 1;
        type = attributes.get("t") ?? "n";
        text = "";
        formula = false;
      } else if (name === "f") formula = true;
      else if (name === "rPh") aside++;
      else if (name === "v" || name === "t") reading = !aside;
    },
    text(part) {
      if (reading) text += part;
    },
    close(name) {
      if (name === "v" || name === "t") reading = false;
      else if (name === "rPh") aside--;
      else if (name === "row") {
        if (row.length) rows.push(row);
      } else if (name === "c" && column >= 0 && column < mostColumns) {
        if (formula) problems.formulas++;
        else if (type === "e") problems.errors++;
        if (formula || type === "e" || !text) return;
        if (type === "s") text = shared[Number(text)] ?? "";
        else if (type === "inlineStr" || type === "str") text = unescape(text);
        else if (type === "b") text = text === "1" ? "TRUE" : "FALSE";
        else
          problems.numbers.set(column, (problems.numbers.get(column) ?? 0) + 1);
        total += text.length;
        cells += Math.max(1, column + 1 - row.length);
        if (total > mostText || cells > mostCells)
          throw Error("This sheet holds more text than can be read at once.");
        while (row.length < column) row.push("");
        row[column] = text;
      }
    },
  });
  return rows;
}

export function readXlsx(bytes: Uint8Array): Incoming {
  let macros = false;
  const files = unzip(bytes, {
    wanted(name) {
      macros ||= /vbaProject|macrosheets/i.test(name);
      return /^\/?xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]{1,100}\.xml)$/i.test(
        name,
      );
    },
    maxBytes: 128 * 1024 * 1024,
    maxFiles: 2_000,
  });
  if (macros)
    throw Error("This file has macros. Save it as an Excel workbook (.xlsx).");
  const parts = new Map(
    [...files].map(([name, body]) => [
      name.replace(/^\//, "").toLowerCase(),
      body,
    ]),
  );
  const part = (name: string) => {
    const body = parts.get(name.toLowerCase());
    return body && strFromU8(body);
  };
  const workbook = part("xl/workbook.xml"),
    links = part("xl/_rels/workbook.xml.rels");
  if (!workbook || !links) throw Error("This is not an Excel workbook.");
  const targets = new Map<string, string>(),
    sheets: string[] = [];
  scanXml(links, limits, {
    open(name, attributes) {
      if (name === "Relationship")
        targets.set(
          attributes.get("Id") ?? "",
          (attributes.get("Target") ?? "").replace(/^\/?(?:xl\/)?/, "xl/"),
        );
    },
    text() {},
    close() {},
  });
  scanXml(workbook, limits, {
    open(name, attributes) {
      if (name !== "sheet") return;
      for (const [key, id] of attributes)
        if (key.endsWith(":id") && targets.has(id))
          sheets.push(targets.get(id)!);
    },
    text() {},
    close() {},
  });
  const strings = part("xl/sharedStrings.xml");
  const shared = strings ? readShared(strings) : [];
  const headOf = (rows: string[][]) =>
    rows.find((row) => row.some((cell) => cell.trim())) ?? [];
  // Somebody may have added a sheet of notes before ours.
  for (const name of [...new Set(sheets)].slice(0, 50)) {
    const xml = part(name);
    if (!xml) continue;
    const problems: Problems = { formulas: 0, errors: 0, numbers: new Map() };
    const rows = readSheet(xml, shared, problems),
      names = headOf(rows).map((cell) => cell.trim().toLowerCase());
    if (!names.includes("id")) continue;
    const { formulas, errors } = problems;
    let numbers = 0;
    for (const [column, count] of problems.numbers)
      if (names[column] !== "limit") numbers += count;
    const say = (count: number, one: string, many: string) =>
      count ? [count === 1 ? "1 " + one : count + " " + many] : [];
    // A Dialogue CSV that somebody saved as a workbook keeps the apostrophes
    // that guard it against formulas.
    const found = fromTable(
      names.includes("consequence")
        ? rows.map((row) => Array.from(row, (cell) => plainCell(cell ?? "")))
        : rows,
    );
    return {
      ...found,
      notes: [
        ...say(
          formulas,
          "cell holds a formula and was left out.",
          "cells hold formulas and were left out.",
        ),
        ...say(
          errors,
          "cell holds an error and was left out.",
          "cells hold errors and were left out.",
        ),
        ...say(
          numbers,
          "cell was turned into a number. Check that it still says the same.",
          "cells were turned into numbers. Check that they still say the same.",
        ),
      ],
    };
  }
  throw Error(
    "No sheet has a column called id. Start from an exported Excel file.",
  );
}

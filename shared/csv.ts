// Spreadsheet exchange. Exports start with a UTF-8 byte order mark so Excel
// on Windows detects the encoding. An apostrophe goes before anything that a
// spreadsheet would evaluate as a formula, also where a program that splits
// at semicolons, tabs or line breaks starts a new cell.
const formula = "=+-@＝＋－＠\t\r";
const breaks = ";\t\r\n";
export const BOM = "\uFEFF";
/**
 * The places where a cell can start and hold a formula, from first to last.
 * Apostrophes and spaces in between change nothing, so the places are the
 * same with and without the guard.
 */
function risks(cell: string) {
  const found: number[] = [];
  let risky = false;
  for (let i = cell.length - 1; i >= 0; i--) {
    // Here "risky" is about the text after this character.
    if (risky && breaks.includes(cell[i])) found.push(i + 1);
    risky =
      formula.includes(cell[i]) ||
      (risky && (cell[i] === "'" || !cell[i].trim()));
  }
  if (risky) found.push(0);
  return found.reverse();
}
export function csvCell(cell: string) {
  let out = "",
    from = 0;
  for (const at of risks(cell)) {
    out += cell.slice(from, at) + "'";
    from = at;
  }
  return '"' + (out + cell.slice(from)).replaceAll('"', '""') + '"';
}
export function toCsv(rows: string[][]) {
  return BOM + rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}
/** Undo the formula guard added by csvCell. */
export function plainCell(cell: string) {
  let out = "",
    from = 0;
  for (const at of risks(cell))
    if (cell[at] === "'") {
      out += cell.slice(from, at);
      from = at + 1;
    }
  return out + cell.slice(from);
}
// Spreadsheets save with the regional list separator. Pick the separator
// that occurs most often outside quotes on the first record.
function separator(text: string) {
  const counts = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === "\n" || ch === "\r")) break;
    else if (!quoted && ch in counts) counts[ch as keyof typeof counts]++;
  }
  return (Object.keys(counts) as (keyof typeof counts)[]).reduce((a, b) =>
    counts[b] > counts[a] ? b : a,
  );
}
/**
 * RFC 4180 records: quoted fields may contain separators, doubled quotes and
 * line breaks. Strips a leading byte order mark and skips blank lines.
 */
export function parseCsv(source: string): string[][] {
  const text = source.startsWith(BOM) ? source.slice(1) : source;
  const sep = separator(text);
  const rows: string[][] = [];
  let cells = 0,
    row: string[] = [],
    cell = "",
    quoted = false,
    touched = false;
  const endCell = () => {
    // A file of nothing but separators would fill the memory.
    if (++cells > 5_000_000)
      throw Error("The CSV file has more than 5 million cells. Split it.");
    row.push(cell);
    cell = "";
    touched = false;
  };
  const endRow = () => {
    endCell();
    if (row.length > 1 || row[0] !== "") rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"' && !touched) {
      quoted = touched = true;
    } else if (ch === sep) endCell();
    else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else {
      cell += ch;
      touched = true;
    }
  }
  if (quoted) throw Error("The CSV file has an unclosed quote.");
  if (cell || touched || row.length) endRow();
  return rows;
}

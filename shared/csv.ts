// Spreadsheet exchange. Exports start with a UTF-8 byte order mark so Excel
// on Windows detects the encoding, and neutralize cells a spreadsheet would
// evaluate as formulas by prefixing an apostrophe.
const formula = /^\s*[=+@-]/;
export const BOM = "\uFEFF";
export function csvCell(cell: string) {
  return (
    '"' + (formula.test(cell) ? "'" : "") + cell.replaceAll('"', '""') + '"'
  );
}
export function toCsv(rows: string[][]) {
  return BOM + rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}
/** Undo the formula guard added by csvCell. */
export function plainCell(cell: string) {
  return cell.startsWith("'") && formula.test(cell.slice(1))
    ? cell.slice(1)
    : cell;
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
  let row: string[] = [],
    cell = "",
    quoted = false,
    touched = false;
  const endCell = () => {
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

import { inflateSync } from "node:zlib";

// Reads PDF files that pdfkit wrote, just well enough to check them: the words
// of each page with their place and font, bookmarks, links and page labels.

export type Word = {
  text: string;
  x: number;
  y: number;
  size: number;
  font: string;
};
export type PdfPage = {
  width: number;
  height: number;
  words: Word[];
  /** The text from top to bottom, one line for each height. */
  lines: string[];
  links: string[];
};

export function readPdf(file: Buffer) {
  const raw = file.toString("latin1");
  const objects = new Map<number, { dict: string; stream?: Buffer }>();
  for (const m of raw.matchAll(/(?:^|\n)(\d+) 0 obj\n/g)) {
    const from = m.index + m[0].length;
    const mark = raw.indexOf("\nstream\n", from),
      end = raw.indexOf("\nendobj", from);
    if (mark < 0 || mark > end) {
      objects.set(Number(m[1]), { dict: raw.slice(from, end) });
      continue;
    }
    const dict = raw.slice(from, mark);
    const length = Number(/\/Length (\d+)/.exec(dict)![1]);
    const data = file.subarray(mark + 8, mark + 8 + length);
    objects.set(Number(m[1]), {
      dict,
      stream: dict.includes("/FlateDecode") ? inflateSync(data) : data,
    });
  }
  const at = (id: string | undefined) => objects.get(Number(id))!;
  const text = (hex: string) => {
    const data = Buffer.from(hex, "hex");
    if (data[0] !== 0xfe || data[1] !== 0xff) return data.toString("latin1");
    return data.subarray(2).swap16().toString("utf16le");
  };
  /** A PDF string, written as (text) or <hex>. */
  const string = (dict: string, key: string) => {
    const start = dict.indexOf("/" + key + " ") + key.length + 2;
    if (dict[start] === "<")
      return text(dict.slice(start + 1, dict.indexOf(">", start)));
    let out = "";
    for (let i = start + 1; dict[i] !== ")"; i++) {
      if (dict[i] !== "\\") out += dict[i];
      else {
        const next = dict[++i];
        out += next === "n" ? "\n" : next === "r" ? "\r" : next;
      }
    }
    return text(Buffer.from(out, "latin1").toString("hex"));
  };

  const fonts = new Map<
    string,
    { name: string; letters: Map<string, string> }
  >();
  const fontOf = (id: string) => {
    let font = fonts.get(id);
    if (!font) {
      const { dict } = at(id);
      const cmap = at(/\/ToUnicode (\d+)/.exec(dict)![1]).stream!.toString();
      const letters = new Map<string, string>();
      for (const block of cmap.matchAll(/beginbfrange([^]*?)endbfrange/g))
        for (const range of block[1].matchAll(
          /<([\da-f]+)> <[\da-f]+> \[([^\]]*)\]/gi,
        )) {
          let code = parseInt(range[1], 16);
          for (const value of range[2].matchAll(/<([\da-f ]*)>/gi))
            letters.set(
              (code++).toString(16).padStart(4, "0"),
              text("feff" + value[1].replaceAll(" ", "")),
            );
        }
      font = { name: /\/BaseFont \/\w+\+(\S+)/.exec(dict)![1], letters };
      fonts.set(id, font);
    }
    return font;
  };

  const root = [...objects.values()].find((o) =>
    o.dict.includes("/Type /Catalog"),
  )!.dict;
  const kids = /\/Kids \[([^\]]*)\]/.exec(
    at(/\/Pages (\d+)/.exec(root)![1]).dict,
  )![1];
  const pageIds = [...kids.matchAll(/(\d+) 0 R/g)].map((m) => m[1]);
  const pages = pageIds.map((id): PdfPage => {
    const { dict } = at(id);
    const box = /\/MediaBox \[\S+ \S+ (\S+) ([^\]]+)\]/.exec(dict)!;
    const resources = at(/\/Resources (\d+)/.exec(dict)![1]).dict;
    const names = new Map(
      [...resources.matchAll(/\/(F\d+) (\d+) 0 R/g)].map((m) => [m[1], m[2]]),
    );
    const content = at(/\/Contents (\d+)/.exec(dict)![1]).stream!.toString();
    const words: Word[] = [];
    let word: Word | undefined;
    for (const m of content.matchAll(
      /\/(F\d+) (\S+) Tf|(\S+) (\S+) Tm|\[([^\]]*)\] TJ/g,
    )) {
      if (m[1])
        word = {
          text: "",
          x: 0,
          y: 0,
          size: Number(m[2]),
          font: names.get(m[1])!,
        };
      else if (m[3]) {
        word = { ...word!, text: "", x: Number(m[3]), y: Number(m[4]) };
        words.push(word);
      } else
        for (const hex of m[5].matchAll(/<([\da-f]+)>/g))
          for (const code of hex[1].match(/.{4}/g)!)
            word!.text += fontOf(word!.font).letters.get(code) ?? "";
    }
    for (const w of words) w.font = fontOf(w.font).name;
    const rows = new Map<number, Word[]>();
    for (const w of words) rows.set(w.y, [...(rows.get(w.y) ?? []), w]);
    const notes = /\/Annots \[([^\]]*)\]/.exec(dict)?.[1] ?? "";
    return {
      width: Number(box[1]),
      height: Number(box[2]),
      words,
      lines: [...rows]
        .sort((a, b) => a[0] - b[0])
        .map(([, row]) =>
          row
            .sort((a, b) => a.x - b.x)
            .map((w) => w.text)
            .join(""),
        ),
      links: [...notes.matchAll(/(\d+) 0 R/g)].flatMap((m) => {
        const action = at(/\/A (\d+)/.exec(at(m[1]).dict)![1]).dict;
        return [string(action, action.includes("/URI") ? "URI" : "D")];
      }),
    };
  });

  type Mark = { title: string; page: number; marks: Mark[] };
  const marks = (dict: string): Mark[] => {
    const out: Mark[] = [];
    let id = /\/First (\d+)/.exec(dict)?.[1];
    while (id) {
      const own = at(id).dict;
      out.push({
        title: string(own, "Title"),
        page: pageIds.indexOf(/\/Dest \[(\d+)/.exec(own)![1]) + 1,
        marks: marks(own),
      });
      id = /\/Next (\d+)/.exec(own)?.[1];
    }
    return out;
  };
  const outline = /\/Outlines (\d+)/.exec(root)?.[1];
  return { pages, root, bookmarks: outline ? marks(at(outline).dict) : [] };
}

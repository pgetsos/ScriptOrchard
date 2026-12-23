import type { Page } from "@playwright/test";
import type { Random } from "./random.ts";
import { deflateSync } from "node:zlib";

// Scenes with pictures and footnotes, as the editor itself writes them.

export const picture = "0b5e9a52-7c1f-4c33-9d68-1f1c2a3b4c5d";
const words =
  "tide harbour lantern winter road letter bell quiet φως שלום 灯火 don’t “so” A&amp;B 1&lt;2 é".split(
    " ",
  );
const line = (r: Random, most = 7) =>
  Array.from({ length: 1 + r.below(most) }, () => r.pick(words)).join(" ");

const marks = ["strong", "em", "u", "s", "mark", "sup", "sub"];
/** Text with marks. The editor nests marks in an order of its own. */
function inline(r: Random, most = 4) {
  let html = "";
  for (let i = 0; i <= r.below(most); i++) {
    const tag = r.pick(marks);
    html += r.chance(0.3)
      ? `<${tag}>${line(r, 3)}</${tag}>`
      : r.chance(0.1)
        ? `<a target="_blank" rel="noopener noreferrer nofollow" href="https://example.org/${r.below(99)}?a=1&amp;b=2">${line(r, 2)}</a>`
        : line(r);
    html += r.chance(0.08) ? "<br>" : " ";
  }
  return html + r.pick(words);
}
export const noteHtml = (r: Random) =>
  `<span data-footnote="${crypto.randomUUID()}">${r.chance(0.1) ? "" : inline(r, 3)}</span>`;
const prose = (r: Random) => {
  let html = inline(r);
  while (r.chance(0.3))
    html += noteHtml(r) + (r.chance(0.5) ? " " : "") + line(r);
  return html;
};
export function figureHtml(r: Random) {
  const width = r.chance(0.5) ? ` data-width="${10 + r.below(91)}"` : "",
    align = r.chance(0.5)
      ? ` data-align="${r.pick(["left", "center", "right"])}"`
      : "",
    // The cleaner takes no < and > there, not even as signs.
    alt = r.pick(["", ' alt=""', ` alt="${line(r).replaceAll("&lt;", "‹")}"`]),
    size = r.chance(0.7)
      ? ` width="${1 + r.below(4000)}" height="${1 + r.below(4000)}"`
      : "",
    caption = r.chance(0.5) ? `<figcaption>${inline(r, 2)}</figcaption>` : "";
  return `<figure${width}${align}><img src="/api/media/${picture}"${alt}${size}>${caption}</figure>`;
}
export function sceneHtml(r: Random, deep = 0): string {
  let html = "";
  for (let i = 0; i <= r.below(deep ? 2 : 7); i++) {
    const kind = r.below(deep ? 5 : 9);
    if (kind < 3) html += `<p>${r.chance(0.1) ? "" : prose(r)}</p>`;
    else if (kind === 3) html += figureHtml(r);
    else if (kind === 4)
      html += `<h${1 + r.below(3)}>${prose(r)}</h1>`.replace(
        /<h(\d)>(.*)<\/h1>$/s,
        "<h$1>$2</h$1>",
      );
    else if (kind === 5)
      html += `<ul>${"x".repeat(1 + r.below(3)).replace(/x/g, () => `<li><p>${prose(r)}</p></li>`)}</ul>`;
    else if (kind === 6) html += `<blockquote>${sceneHtml(r, 1)}</blockquote>`;
    else if (kind === 7) html += "<hr>";
    else html += `<p style="text-align: center;">${prose(r)}</p>`;
  }
  return html;
}

/** What the scene editor makes of HTML, without storing anything. */
export const throughEditor = (page: Page, html: string[]) =>
  page.evaluate((list) => {
    const { editor } = document.querySelector(".tiptap") as any;
    return list.map((html) => {
      editor.commands.setContent(html, { emitUpdate: false });
      return editor.getHTML() as string;
    });
  }, html);

/** A real PNG of one colour, with extra parts if wanted. */
export function png(width: number, height: number, extra: Buffer[] = []) {
  const chunk = (name: string, data: Buffer) => pngPart(name, data);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.alloc(1 + width * 3, 120);
  row[0] = 0;
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", head),
    ...extra,
    chunk(
      "IDAT",
      deflateSync(Buffer.concat(Array.from({ length: height }, () => row))),
    ),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
export function pngPart(name: string, data: Buffer) {
  const body = Buffer.concat([Buffer.from(name, "latin1"), data]);
  let crc = ~0;
  for (const byte of body) {
    crc ^= byte;
    for (let i = 0; i < 8; i++)
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(~crc >>> 0, body.length + 4);
  return out;
}

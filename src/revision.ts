import { diffArrays } from "diff";
import { htmlText } from "../shared/text.ts";
import { wrapPhrases } from "./find.ts";

// Applies an AI revision of a whole scene paragraph by paragraph. Unchanged
// paragraphs keep their original markup (Codex links, highlights, alignment),
// so comments anchored to their text stay in place. Each changed run of
// paragraphs is a change the writer can keep or reject.

export type Block = { html: string; text: string };
export type Hunk = { changed: boolean; before: Block[]; after: Block[] };

// Typography differences (curly quotes, dashes) do not count as changes.
const normal = (text: string) =>
  text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
const voids = new Set(["br", "hr", "img", "wbr"]);

/** Split editor HTML into its top-level blocks. */
export function splitBlocks(html: string): Block[] {
  const blocks: Block[] = [];
  const tags =
    /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)(?:[^>"']|"[^"]*"|'[^']*')*>/g;
  let depth = 0,
    start = 0,
    loose = "";
  let leading = "";
  const push = (piece: string) => {
    const text = normal(htmlText(piece));
    if (text || /<(hr|img|table)\b/i.test(piece)) {
      blocks.push({ html: leading + piece, text });
      leading = "";
    } else if (blocks.length) blocks.at(-1)!.html += piece;
    // Empty paragraphs travel with their neighbours.
    else leading += piece;
  };
  for (const m of html.matchAll(tags)) {
    if (!m[2]) continue;
    const name = m[2].toLowerCase();
    const selfClosing = voids.has(name) || m[0].endsWith("/>");
    if (depth === 0) {
      loose += html.slice(start, m.index);
      if (loose.trim()) push("<p>" + loose.trim() + "</p>");
      loose = "";
      start = m.index;
    }
    if (m[1]) depth = Math.max(0, depth - 1);
    else if (!selfClosing) depth++;
    if (depth === 0) {
      const end = m.index + m[0].length;
      push(html.slice(start, end));
      start = end;
    }
  }
  const rest = html.slice(start);
  if (rest.trim()) push(depth ? rest : "<p>" + rest.trim() + "</p>");
  if (leading) blocks.push({ html: leading, text: "" });
  return blocks;
}

/** Group the differences between two block lists into changes. */
export function planRevision(before: Block[], after: Block[]): Hunk[] {
  const hunks: Hunk[] = [];
  let a = 0,
    b = 0;
  for (const part of diffArrays(
    before.map((x) => x.text),
    after.map((x) => x.text),
  )) {
    const n = part.count ?? part.value.length;
    if (!part.added && !part.removed) {
      hunks.push({
        changed: false,
        before: before.slice(a, a + n),
        after: after.slice(b, b + n),
      });
      a += n;
      b += n;
      continue;
    }
    let last = hunks.at(-1);
    if (!last?.changed)
      hunks.push((last = { changed: true, before: [], after: [] }));
    if (part.removed) {
      last.before.push(...before.slice(a, a + n));
      a += n;
    } else {
      last.after.push(...after.slice(b, b + n));
      b += n;
    }
  }
  return hunks;
}

/** Codex links and highlights in the original, to restore in revised text. */
export function phrases(html: string) {
  const found = new Map<
    string,
    { text: string; open: string; close: string }
  >();
  for (const m of html.matchAll(
    /(<(span|a)\b[^>]*\bdata-codex="[^"]*"[^>]*>|<mark\b[^>]*>)([^<]+)<\/(span|a|mark)>/gi,
  )) {
    const text = htmlText(m[3]);
    if (!text.trim() || found.has(text)) continue;
    const tag = m[2] ? m[2].toLowerCase() : "mark";
    found.set(text, { text, open: m[1], close: "</" + tag + ">" });
  }
  return [...found.values()];
}

/**
 * The merged scene. Accepted changes use the revised blocks with known Codex
 * links and highlights restored; rejected changes keep the original blocks.
 */
export function mergeRevision(
  hunks: Hunk[],
  accept: (index: number) => boolean,
  original = "",
) {
  const restore = phrases(original);
  return hunks
    .map((h, i) =>
      !h.changed
        ? h.before.map((x) => x.html).join("")
        : accept(i)
          ? h.after.map((x) => wrapPhrases(x.html, restore)).join("")
          : h.before.map((x) => x.html).join(""),
    )
    .join("");
}

import { t } from "./i18n.ts";
import { diffArrays } from "diff";
import { separateNotes } from "../shared/noteParts.ts";
import { htmlText, tagAttributes } from "../shared/text.ts";
import { blocksOf } from "./blocks.ts";
import { wrapPhrases } from "./find.ts";
import { withDropped } from "./originals.ts";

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

/** Split editor HTML into its top-level blocks. */
export function splitBlocks(html: string): Block[] {
  const blocks: Block[] = [];
  let leading = "";
  for (const { name, raw } of blocksOf(html)) {
    let piece = raw.trim();
    if (!piece) continue;
    if (!name) piece = "<p>" + piece + "</p>";
    let text = normal(htmlText(piece));
    if (name === "figure") {
      const alt = tagAttributes(/<img\b[^>]*>/i.exec(piece)?.[0] ?? "").get(
        "alt",
      );
      text =
        "[" +
        (alt ? t("Picture: {text}", { text: alt }) : t("Picture")) +
        "] " +
        text;
    }
    if (text || /<(hr|img|table)\b/i.test(piece)) {
      blocks.push({ html: leading + piece, text });
      leading = "";
    } else if (blocks.length) blocks.at(-1)!.html += piece;
    // Empty paragraphs travel with their neighbours.
    else leading += piece;
  }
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
  const old = (h: Hunk) => h.before.map((x) => x.html).join("");
  const parts = hunks.map((h, i) =>
    h.changed && accept(i)
      ? h.after.map((x) => wrapPhrases(x.html, restore)).join("")
      : old(h),
  );
  // Footnotes and pictures that a model left out stay with their passage.
  const kept = parts.join("");
  return separateNotes(
    parts
      .map((html, i) =>
        hunks[i].changed && accept(i)
          ? withDropped(html, old(hunks[i]), kept)
          : html,
      )
      .join(""),
  );
}

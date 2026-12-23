import { decodeText, type Encoding } from "../../shared/encodings.ts";
import { cleanText } from "../../shared/doc.ts";
import type { Reading } from "../../shared/imports.ts";
import { blank } from "../../shared/model.ts";
import { isSystemFile, unzip, zipNames } from "../unzip.ts";
import { isHeading, sortBook, type Part } from "./book.ts";
import { ImportError } from "./problem.ts";
import { complete, findings, finisher, markdownParts } from "./markdown.ts";
import { plainParts } from "./plain.ts";

// Reads a ZIP archive with one text file for each chapter. Folders are acts.

const order = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const picture = /\.(?:png|jpe?g|webp)$/i;
/** "03 - The mill.md" as "The mill". A number alone names nothing. */
const nameOf = (file: string) =>
  file
    .replace(/\.[^.]{1,10}$/, "")
    .replace(/^\d{1,4}(?:[\s._–—-]+|$)/, "")
    .replaceAll("_", " ")
    .trim();
/** The place of a picture, seen from the folder of a file. */
function resolve(folder: string[], address: string) {
  let path;
  try {
    path = decodeURIComponent(address.split(/[?#]/)[0]);
  } catch {
    return "";
  }
  const parts = path.startsWith("/") ? [] : [...folder];
  for (const part of path.split("/"))
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  return parts.join("/");
}

export function readChapters(
  archive: Buffer,
  isChapter: RegExp,
  wanted?: Encoding,
): Reading {
  const found = findings();
  const files = unzip(archive, {
    wanted: (name) =>
      !isSystemFile(name) && (isChapter.test(name) || picture.test(name)),
    maxBytes: 100_000_000,
    maxFiles: 5000,
  });
  let list = [...files.keys()]
    .filter((name) => isChapter.test(name))
    .map((name) => ({ name, path: name.split("/").filter(Boolean) }))
    .sort((a, b) => {
      for (let i = 0; i < a.path.length && i < b.path.length; i++) {
        const by = order.compare(a.path[i], b.path[i]);
        if (by) return by;
      }
      return a.path.length - b.path.length;
    });
  if (!list.length) throw new ImportError("There is no text in this archive.");
  // A folder that holds everything is no act.
  const [first] = list;
  let shared = 0;
  while (
    first.path.length > shared + 1 &&
    list.every(
      ({ path }) =>
        path.length > shared + 1 && path[shared] === first.path[shared],
    )
  )
    shared++;

  const p = blank(),
    parts: Part[] = [],
    loose: string[] = [],
    shown = new Set<string>();
  const say = (level: number, text: string) =>
    parts.push({ type: "heading", level, inline: [{ text }] });
  let encoding: Encoding | undefined,
    damaged = 0,
    folders: string[] = [],
    length = 0;
  for (const { name, path } of list) {
    const read = decodeText(files.get(name)!, wanted);
    if (!read) {
      found.left.add("file", 1, name);
      continue;
    }
    length += read.text.length;
    if (length > 16_000_000)
      throw new ImportError(
        "These files hold more text than can be read at once. Import a part of them.",
      );
    encoding ??= read.encoding;
    damaged += read.damaged ?? 0;
    const text = cleanText(read.text.replace(/\r\n?/g, "\n"));
    const folder = path.slice(0, -1);
    const {
      parts: own,
      data,
      loose: more,
    } = /\.(?:txt|text)$/i.test(name)
      ? { parts: plainParts(text), data: undefined, loose: [] }
      : markdownParts(text, found, (address) => {
          const at = resolve(folder, address);
          if (picture.test(at)) shown.add(at);
          return picture.test(at) ? files.get(at) : undefined;
        });
    for (const line of more) loose.push(line);
    if (!own.length && data?.title) {
      // Nothing but data: this file is about the book.
      p.title = data.title;
      p.author ||= data.author;
      p.language ||= data.language || undefined;
      continue;
    }
    p.author ||= data?.author ?? "";
    const inside = folder.slice(shared);
    // Two levels of folders are acts and chapters, so files are scenes.
    const deep = inside.length > 1;
    if (!inside.length && folders.length) say(1, "");
    for (const [level, title] of inside.slice(0, 2).entries())
      if (title !== folders[level] || (level && inside[0] !== folders[0]))
        say(level + 1, nameOf(level ? inside.slice(1).join("/") : title));
    folders = inside;
    const top = deep ? 3 : 2;
    // The first heading is the title of the file. Those of the same level start
    // others, and smaller ones start scenes.
    const levels = own.flatMap((part) => (isHeading(part) ? [part.level] : [])),
      start = isHeading(own[0]) ? own[0].level : 0;
    if (!start) say(top, data?.title || nameOf(path.at(-1)!));
    // Below a title, only the next level can be one. Others are in the text.
    const next = start ? start + 1 : Math.min(...levels, 9);
    for (const part of own) {
      if (!isHeading(part)) parts.push(part);
      else if (start && part.level <= start)
        parts.push({ ...part, level: top });
      else
        parts.push({
          ...part,
          level: deep
            ? 4 + part.level - next
            : Math.min(6, 3 + part.level - next),
        });
    }
  }
  sortBook(p, parts, {
    roles: { 1: "act", 2: "chapter", 3: "scene" },
    breaks: false,
    finish: finisher(found),
  });
  for (const name of zipNames(archive))
    if (
      !name.endsWith("/") &&
      !isSystemFile(name) &&
      !isChapter.test(name) &&
      !shown.has(name)
    )
      found.left.add("file", 1, name);
  if (damaged) found.moved.add("damaged", damaged);
  return { ...complete(p, found, loose), ...(encoding ? { encoding } : {}) };
}

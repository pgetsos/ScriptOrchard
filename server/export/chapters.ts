import { zipSync, type Zippable } from "fflate";
import { fileName } from "../../shared/exports.ts";
import { toMarkdown } from "../../shared/toMarkdown.ts";
import { printed, type Edition } from "./edition.ts";

/** A ZIP archive with a Markdown file for each chapter, and a folder for each act. */
export function chaptersFile(e: Edition) {
  const files: Zippable = {};
  const add = (path: string, parts: string[]) => {
    files[path] = Buffer.from(parts.filter(Boolean).join("\n\n") + "\n");
  };
  const heading = (level: number, text: string) =>
    "#".repeat(level) +
    " " +
    toMarkdown([{ type: "paragraph", inline: [{ text }] }]);
  // A folder has no extension, and its name can't end with a dot.
  const folderName = (name: string) => fileName(name, "").slice(0, -1);
  const root = folderName(e.title);
  // Names and text of JSON are also valid in YAML.
  add(root + "/book.md", [
    [
      "---",
      "title: " + JSON.stringify(e.title),
      ...(e.author ? ["author: " + JSON.stringify(e.author)] : []),
      ...(e.language ? ["lang: " + e.language] : []),
      "---",
    ].join("\n"),
  ]);
  let n = 0;
  const count = e.acts.reduce((n, act) => n + act.chapters.length, 0);
  const numbered = (n: number, of: number, name: string) =>
    String(n).padStart(String(of).length, "0") + " " + name;
  for (const [i, act] of e.acts.entries()) {
    const folder = act.name
      ? "/" + folderName(numbered(i + 1, e.acts.length, act.name))
      : "";
    for (const chapter of act.chapters) {
      const parts = [heading(1, chapter.name)],
        notes: string[] = [];
      for (const [i, { title, blocks }] of printed(chapter, e).entries()) {
        if (title) parts.push(heading(2, title));
        else if (i) parts.push("* * *");
        parts.push(toMarkdown(blocks, { rich: true, deeper: 2, notes }));
      }
      add(
        root +
          folder +
          "/" +
          fileName(numbered(++n, count, chapter.name), "md"),
        [...parts, ...notes],
      );
    }
  }
  return zipSync(files, { mtime: e.date });
}

import { tally, type Left, type Reading } from "../shared/imports.ts";
import { schema } from "../shared/schema.ts";
import { isSystemFile, unzip, zipNames } from "./unzip.ts";
import { parse } from "yaml";
import {
  blank,
  id,
  newScene,
  type Project,
  type Message,
} from "../shared/model.ts";

function frontmatter(source: string) {
  const header = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(source);
  if (!header) throw Error("Missing Markdown header");
  return {
    meta: parse(header[1], { schema: "failsafe", maxAliasCount: 0 }),
    body: source.slice(header[0].length),
  };
}

const wanted = (name: string) =>
  /^(novel\.md|(?:chats|snippets)\/[^/]+\.md|[^/]+\/[^/]+\/(?:entry\.md|metadata\.json))$/.test(
    name,
  );
/** What an entry can say about itself that is read below. */
const known = new Set(
  "name type aliases tags alwaysIncludeInContext noAutoInclude doNotTrack".split(
    " ",
  ),
);
const empty = (value: unknown) =>
  value === null ||
  value === false ||
  value === "" ||
  (typeof value === "object" && !Object.keys(value).length);

export const importArchive = (buffer: Buffer): Project =>
  readArchive(buffer).project;
export function readArchive(buffer: Buffer): Reading & { project: Project } {
  const maxFiles = 20_000,
    left = tally<Left>();
  for (const name of zipNames(buffer, maxFiles))
    if (!wanted(name) && !isSystemFile(name)) left.add("file", 1, name);
  const files = unzip(buffer, { wanted, maxBytes: 8_000_000, maxFiles });
  const read = (name: string) => {
    const file = files.get(name);
    if (!file) throw Error("Choose a full NovelCrafter Markdown ZIP");
    return file
      .toString("utf8")
      .replace(/\r\n?/g, "\n")
      .replace(/^\uFEFF/, "");
  };
  const p = blank();
  const [intro, ...acts] = read("novel.md").split(/^## /m);
  const [title, author] = intro.split("\n");
  p.title = title.replace(/^# /, "").trim();
  p.author = author?.replace(/^by /, "").trim() || "";
  p.acts = acts.map((act) => {
    const [heading, ...chapters] = act.split(/^### /m);
    return {
      id: id(),
      title: heading.trim(),
      chapters: chapters.map((raw) => {
        const [label, ...rest] = raw.split("\n");
        const scenes = rest
          .join("\n")
          .split(/^\* \* \*[ \t]*$/m)
          .map((chunk) => {
            const divider = /^---[ \t]*$/m.exec(chunk);
            return {
              ...newScene(),
              summary: divider ? chunk.slice(0, divider.index).trim() : "",
              body: (divider
                ? chunk.slice(divider.index + divider[0].length)
                : chunk
              ).trim(),
            };
          });
        return {
          id: id(),
          title: label.replace(/^Chapter \d+(:\s*)?/i, "").trim(),
          scenes,
        };
      }),
    };
  });
  for (const path of files.keys()) {
    if (path.endsWith("/metadata.json")) {
      const { id, attributes: a } = JSON.parse(read(path));
      for (const [key, value] of Object.entries(a))
        if (!known.has(key) && !empty(value)) left.add("field", 1, key);
      const { body } = frontmatter(
        read(path.replace(/metadata.json$/, "entry.md")),
      );
      const category =
        (
          {
            characters: "Characters",
            locations: "Locations",
            objects: "Objects/Items",
            lore: "Lore",
            other: a.tags?.includes("framework") ? "Framework" : "Other",
          } as Record<string, string>
        )[path.split("/")[0]] || a.type;
      p.entries.push({
        id,
        title: a.name,
        aliases: a.aliases ?? [],
        tags: a.tags ?? [],
        body,
        category,
        always: a.alwaysIncludeInContext ?? false,
        manual: !!(a.noAutoInclude || a.doNotTrack),
      });
    } else if (/^(snippets|chats)\//.test(path)) {
      const { meta, body } = frontmatter(read(path));
      const base = {
        id: id(),
        title: meta.title || "",
        pinned: meta.favourite === "true",
        date: path.split("/")[1].slice(0, 10),
      };
      if (path.startsWith("snippets/")) p.snippets.unshift({ ...base, body });
      else {
        const chunks = body.split(/^## (User|AI)[ \t]*\n/m);
        const messages: Message[] = [];
        if (chunks[0].trim()) throw Error("Unknown chat format");
        for (let i = 1; i < chunks.length; i += 2)
          messages.push({
            role: chunks[i] === "AI" ? "assistant" : "user",
            content: chunks[i + 1].trim(),
          });
        p.chats.unshift({ ...base, messages });
      }
    }
  }
  return { project: schema.parse(p), left: left.list() };
}

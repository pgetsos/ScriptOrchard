import { decodeText } from "../../shared/encodings.ts";
import { cleanText, toHtml, type Block } from "../../shared/doc.ts";
import type { HeadingChoice, Reading } from "../../shared/imports.ts";
import {
  blank,
  id,
  newAct,
  newChapter,
  newScene,
  type Scene,
} from "../../shared/model.ts";
import { toMarkdown } from "../../shared/toMarkdown.ts";
import { isSystemFile, unzip, zipNames } from "../unzip.ts";
import { actWord, blocksText } from "./book.ts";
import { complete, findings, finisher } from "./markdown.ts";
import { mapPictures } from "./pictures.ts";
import { ImportError } from "./problem.ts";
import { readRtf } from "./rtf.ts";
import {
  attribute,
  childOf,
  childrenOf,
  parseXml,
  xmlText,
  type Node,
} from "./xml.ts";

// Reads a Scrivener project, a folder that was packed as a ZIP archive. One
// file in it, the binder, is a tree of all documents. Each document has files
// of its own for the text, the synopsis, the notes and the comments. Version 3
// keeps them in "Files/Data/<id>/", older ones in "Files/Docs/<number>".
// Nobody has published how all this works, so what isn't known is counted.

/** A binder has about twenty of them for each document. */
const mostTags = 800_000;

type Item = {
  node: Node;
  key: string;
  type: string;
  title: string;
  children: Item[];
};
const wordsOf = (node: Node | undefined) =>
  cleanText(node?.textContent ?? "").trim();
function itemsOf(parent: Node | undefined): Item[] {
  if (!parent) return [];
  return childrenOf(parent, "BinderItem").map((node) => ({
    node,
    key: attribute(node, "UUID") || attribute(node, "ID"),
    type: attribute(node, "Type"),
    title: wordsOf(childOf(node, "Title")).replace(/\s+/g, " "),
    children: itemsOf(childOf(node, "Children")),
  }));
}
/** All documents of a part of the binder, in their order. */
const allOf = (items: Item[]): Item[] =>
  items.flatMap((item) => [item, ...allOf(item.children)]);
const isText = ({ type }: Item) =>
  !/^(?:image|pdf|webarchive|quicktime|audio|video|movie|other|bookmark|web)/i.test(
    type,
  );

/** The names of labels, statuses and other lists, by their number. */
function namesOf(root: Node, settings: string, group: string, name: string) {
  const list = childOf(root, settings, group) ?? childOf(root, settings);
  const names = new Map<string, string>();
  for (const node of list ? childrenOf(list, name) : [])
    names.set(attribute(node, "ID"), wordsOf(childOf(node, "Title") ?? node));
  return names;
}
function keywordsOf(root: Node) {
  const names = new Map<string, string>();
  const add = (list: Node | undefined) => {
    for (const node of list ? childrenOf(list, "Keyword") : []) {
      names.set(attribute(node, "ID"), wordsOf(childOf(node, "Title")));
      add(childOf(node, "Children"));
    }
  };
  add(childOf(root, "Keywords"));
  return names;
}
/** The statuses of a new Scrivener project, in the words of the board. */
const statuses: [RegExp, string][] = [
  [/^(?:to[- ]?do|planned|idea|outline)$/i, "Planned"],
  [/^(?:in progress|first draft|draft|zero draft)$/i, "Draft"],
  [/^(?:revised draft|second draft|revision|review)$/i, "Review"],
  [/^(?:final draft|final|done|complete|completed|finished)$/i, "Complete"],
];

export function readScrivener(
  archive: Buffer,
  wanted?: HeadingChoice,
): Reading {
  const slashes = (name: string) => name.replaceAll("\\", "/");
  const names = zipNames(archive).filter((name) => !isSystemFile(name));
  // A copy from a sync service can hold a second, older one.
  const [binder] = names
    .filter((name) => /\.scrivx$/i.test(name))
    .sort((a, b) => a.length - b.length);
  const base = slashes(binder).replace(/[^/]*$/, "");
  const inside = (name: string) =>
    slashes(name).startsWith(base) ? slashes(name).slice(base.length) : "";
  const files = new Map(
    [
      ...unzip(archive, {
        wanted: (name) =>
          name === binder ||
          /^Files\/(?:(?:Data|Docs|ProjectNotes)\/.*|notes)\.(?:rtf|txt|comments)$/i.test(
            inside(name),
          ),
        maxBytes: 250_000_000,
        maxFiles: 20_000,
      }),
    ].map(([name, data]) => [name === binder ? binder : inside(name), data]),
  );
  const root = parseXml(xmlText(files.get(binder)!), mostTags);
  const top = itemsOf(childOf(root, "Binder"));
  if (!top.length)
    throw new ImportError(
      "There are no documents in this Scrivener project, or it was made by a version that can't be read.",
    );

  const found = findings(),
    { left, moved } = found,
    p = blank();
  const labels = namesOf(root, "LabelSettings", "Labels", "Label"),
    states = namesOf(root, "StatusSettings", "StatusItems", "Status"),
    fields = namesOf(
      root,
      "CustomMetaDataSettings",
      "MetaDataFields",
      "MetaDataField",
    ),
    keywords = keywordsOf(root);

  /** A file of a document, wherever its version keeps it. */
  const fileOf = ({ key }: Item, name: string) =>
    files.get(`Files/Data/${key}/${name}`) ??
    files.get(
      `Files/Docs/${key}${name.replace(/^content/, "").replace(/^(?=[a-z])/, "_")}`,
    );
  const plain = (file: Buffer | undefined) =>
    cleanText(
      (file && decodeText(file)?.text.replace(/\r\n?/g, "\n")) ?? "",
    ).trim();
  function rich(file: Buffer | undefined, title: string, comments?: Comments) {
    if (!file) return [];
    try {
      return readRtf(file, found, comments).filter(
        (part): part is Block =>
          part.type !== "title" &&
          part.type !== "author" &&
          part.type !== "caption" &&
          part.type !== "divider",
      );
    } catch (error) {
      if (!(error instanceof ImportError)) throw error;
      left.add("broken", 1, title);
      return [];
    }
  }

  /** The text of a comment is a document as well, or only words. */
  function textOf(node: Node, title: string): Block[] {
    const text = node.textContent ?? "";
    return /^\s*\{\\rtf/.test(text)
      ? rich(Buffer.from(text.trim(), "latin1"), title)
      : [{ type: "paragraph", inline: [{ text: cleanText(text).trim() }] }];
  }
  type Comments = ReturnType<typeof commentsOf>;
  /**
   * The comments and footnotes beside a text. Links in it say where each of
   * them belongs.
   */
  function commentsOf(item: Item) {
    const known = new Map<string, { note: boolean; blocks: Block[] }>();
    const file = fileOf(item, "content.comments");
    if (file)
      try {
        for (const node of childrenOf(
          parseXml(xmlText(file), mostTags),
          "Comment",
        ))
          known.set(attribute(node, "ID").toLowerCase(), {
            note: /^yes$/i.test(attribute(node, "Footnote")),
            blocks: textOf(node, item.title),
          });
      } catch (error) {
        if (!(error instanceof ImportError)) throw error;
        left.add("broken", 1, "Comments on " + item.title);
      }
    const used = new Set<string>();
    function keep(name: string, quote: string) {
      const { note, blocks } = known.get(name)!;
      used.add(name);
      const key = (note ? "note" : "comment") + ++found.keys;
      if (note) found.notes.set(key, withoutPictures(blocks));
      else
        found.comments.set(key, {
          id: id(),
          quote: quote.replace(/\s+/g, " ").trim().slice(0, 300),
          body: blocksText(blocks),
          author: "Scrivener comment",
          from: 0,
          resolved: false,
        });
      return key;
    }
    return {
      special(address: string, words: string) {
        const name = /^scrivcmt:\/\/([\w-]{1,80})/i
          .exec(address)?.[1]
          .toLowerCase();
        if (name && known.has(name) && !used.has(name))
          return keep(name, words);
        if (/^scrivlnk:/i.test(address)) left.add("link", 1, words);
        return undefined;
      },
      /** Those that no link in the text belongs to. */
      loose: () =>
        [...known]
          .filter(([name]) => !used.has(name))
          .map(([, { blocks }]) => blocksText(blocks)),
    };
  }
  const withoutPictures = (blocks: Block[]) =>
    mapPictures(blocks, ({ alt }) => {
      left.add("picture", 1, alt);
      return undefined;
    });

  /** The words about a document that a scene has no field for. */
  function remarksOf(item: Item) {
    const notes = blocksText(
      withoutPictures(rich(fileOf(item, "notes.rtf"), item.title)),
    );
    const data = childOf(item.node, "MetaData", "CustomMetaData");
    const own = (data ? childrenOf(data, "MetaDataItem") : []).flatMap(
      (node) => {
        const key = wordsOf(childOf(node, "FieldID")),
          value = wordsOf(childOf(node, "Value"));
        return value ? [(fields.get(key) || key) + ": " + value] : [];
      },
    );
    return [notes || plain(fileOf(item, "notes.txt")), own.join("\n")]
      .filter(Boolean)
      .join("\n\n");
  }
  const synopsisOf = (item: Item) =>
    plain(fileOf(item, "synopsis.txt")) ||
    wordsOf(childOf(item.node, "MetaData", "Synopsis"));
  const remark = (body: string, author: string) => ({
    id: id(),
    quote: "",
    body,
    author,
    from: 0,
    resolved: false,
  });

  // What an act or a chapter has no place for goes to its first scene.
  let waiting: NonNullable<Scene["comments"]> = [];
  function fill(scene: Scene, item: Item, blocks: Block[], comments: Comments) {
    scene.body = toHtml(finisher(found)(blocks, scene));
    scene.html = true;
    const meta = childOf(item.node, "MetaData");
    const label = labels.get(wordsOf(childOf(meta, "LabelID"))),
      state = states.get(wordsOf(childOf(meta, "StatusID"))) ?? "",
      own = childOf(item.node, "Keywords") ?? childOf(meta, "Keywords");
    const status = statuses.find(([words]) => words.test(state))?.[1];
    if (status) scene.status = status;
    const tags = [
      label,
      status ? "" : state,
      ...(own ? childrenOf(own, "KeywordID") : []).map((node) =>
        keywords.get(wordsOf(node)),
      ),
    ].filter((tag) => tag && !/^no (?:label|status)$/i.test(tag));
    if (tags.length) scene.labels = tags.join(", ");
    const target = childOf(item.node, "Target") ?? childOf(meta, "Target"),
      words = Number(wordsOf(target));
    if (
      /^words$/i.test(attribute(target, "Type")) &&
      Number.isSafeInteger(words) &&
      words > 0
    )
      scene.target = words;
    for (const text of comments.loose())
      if (text) {
        moved.add("comment");
        (scene.comments ??= []).push(remark(text, "Scrivener comment"));
      }
    if (waiting.length) (scene.comments ??= []).push(...waiting);
    waiting = [];
  }

  // The manuscript, as acts, chapters and scenes.
  let act = p.acts[0],
    chapter = act.chapters[0],
    scene = chapter.scenes[0];
  let actUsed = false,
    chapterUsed = false,
    sceneUsed = false;
  function nextAct(title: string) {
    if (actUsed || chapterUsed || sceneUsed) p.acts.push((act = newAct()));
    act.title = title;
    chapter = act.chapters[0];
    actUsed = true;
    chapterUsed = sceneUsed = false;
  }
  function nextChapter(title: string) {
    if (chapterUsed || sceneUsed) act.chapters.push((chapter = newChapter()));
    chapter.title = title;
    chapterUsed = true;
    sceneUsed = false;
  }
  function nextScene(title: string) {
    if (sceneUsed) chapter.scenes.push((scene = newScene()));
    else scene = chapter.scenes[0];
    scene.title = title;
    sceneUsed = true;
  }
  const draft = top.find(({ type }) => type === "DraftFolder");
  const aside = /^(?:Trash|Research)Folder$/;
  const manuscript =
    draft?.children ?? top.filter(({ type }) => !aside.test(type));
  const folders = manuscript.filter((item) => item.children.length);
  const headings: HeadingChoice =
    wanted ??
    (folders.some(
      (item) =>
        actWord.test(item.title) ||
        item.children.some((x) => x.children.length),
    )
      ? "acts"
      : "chapters");
  // It says so only for documents that belong to the book.
  const included = (item: Item) =>
    /^yes$/i.test(wordsOf(childOf(item.node, "MetaData", "IncludeInCompile")));
  const saysSo = allOf(manuscript).some(included);

  function write(items: Item[], depth: number) {
    for (const item of items) {
      const { title, children } = item,
        role = ["act", "chapter"][headings === "acts" ? depth : depth + 1];
      if (!isText(item)) {
        left.add(/^image/i.test(item.type) ? "picture" : "file", 1, title);
        write(children, depth + 1);
        continue;
      }
      const isAct = role === "act" && !!children.length,
        isChapter = !isAct && !!role;
      if (isAct) nextAct(title);
      else if (isChapter) nextChapter(title);
      const comments = commentsOf(item),
        blocks = rich(fileOf(item, "content.rtf"), title, comments),
        old = blocks.length ? "" : plain(fileOf(item, "content.txt"));
      if (old)
        for (const line of old.split(/\n+/))
          blocks.push({ type: "paragraph", inline: [{ text: line }] });
      const synopsis = synopsisOf(item),
        remarks = remarksOf(item);
      const own = !!blocks.length || !children.length;
      if (synopsis && isChapter && !own) chapter.recap = synopsis;
      else if (synopsis && !own)
        waiting.push(remark(synopsis, "Synopsis of " + title));
      if (remarks) {
        moved.add("docNote");
        waiting.push(
          remark(remarks, own ? "Scrivener notes" : "Notes on " + title),
        );
      }
      if (own) {
        if (saysSo && !included(item)) moved.add("excluded", 1, title);
        nextScene(isAct || isChapter ? "" : title);
        scene.summary = synopsis;
        fill(scene, item, blocks, comments);
      }
      if (children.length && !role && !own) left.add("folder", 1, title);
      write(children, depth + 1);
    }
  }
  write(manuscript, 0);
  if (waiting.length) (scene.comments ??= []).push(...waiting);
  waiting = [];

  // Everything else that has words, as snippets.
  const today = new Date().toISOString().slice(0, 10);
  function keep(title: string, body: string) {
    if (!body.trim()) return;
    moved.add("research");
    p.snippets.push({ id: id(), title, body, pinned: false, date: today });
  }
  function gather(items: Item[], path: string[]) {
    for (const item of items) {
      const here = [...path, item.title || "Untitled"];
      if (isText(item)) {
        const comments = commentsOf(item);
        const scene = newScene(),
          blocks = finisher(found)(
            withoutPictures(
              rich(fileOf(item, "content.rtf"), item.title, comments),
            ),
            scene,
          );
        keep(
          here.slice(-3).join(" › "),
          [
            synopsisOf(item),
            toMarkdown(blocks) || plain(fileOf(item, "content.txt")),
            remarksOf(item),
            ...(scene.comments ?? []).map(({ body }) => body),
            ...comments.loose(),
          ]
            .filter(Boolean)
            .join("\n\n"),
        );
      } else
        left.add(/^image/i.test(item.type) ? "picture" : "file", 1, item.title);
      gather(item.children, here);
    }
  }
  for (const item of top) {
    if (item === draft || manuscript.includes(item)) continue;
    if (item.type === "TrashFolder")
      for (const { title } of allOf(item.children)) left.add("trash", 1, title);
    else gather(item.type === "ResearchFolder" ? item.children : [item], []);
  }
  for (const [name, file] of files)
    if (/^Files\/(?:ProjectNotes\/|notes)/i.test(name))
      keep(
        "Project notes",
        toMarkdown(withoutPictures(rich(file, "Project notes"))),
      );
  left.add(
    "snapshot",
    names.filter((name) => /^Snapshots\/.*\.rtf$/i.test(inside(name))).length,
  );

  const about = childOf(root, "ProjectProperties");
  p.title =
    wordsOf(childOf(about, "ProjectTitle")) ||
    /([^/]+)\.scriv\/$/i.exec(base)?.[1] ||
    slashes(binder)
      .slice(base.length)
      .replace(/\.scrivx$/i, "") ||
    p.title;
  p.author =
    wordsOf(childOf(about, "FullName")) || attribute(root, "Author").trim();
  return {
    ...complete(p, found, found.notes.unused()),
    ...(folders.length ? { headings } : {}),
  };
}

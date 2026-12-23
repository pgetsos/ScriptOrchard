// Decides the questions that merge.ts leaves in a project. The project holds
// their version, the question holds mine.

import { outline, type Conflict, type Project } from "./model.ts";
import { circular } from "./merge.ts";
import { uniqueNotes, wordsWithNotes } from "./noteParts.ts";
import { blocksOf, plainOf } from "./passages.ts";
import { plain, same } from "./patch.ts";
import { encodeText } from "./text.ts";
import { discard, fill } from "./trash.ts";

export type Choice = "mine" | "theirs" | "both" | { text: string };
type Holder = Record<string, unknown> & { id?: string; title?: string };
type Text = { body: string; html: boolean };

const read = (json?: string): unknown => {
  try {
    return json === undefined ? undefined : JSON.parse(json);
  } catch {
    return undefined;
  }
};
/** A passage or the text of a scene. Other text has no format of its own. */
function textOf(value: unknown): Text | undefined {
  if (typeof value === "string") return { body: value, html: false };
  return plain(value) && typeof value.body === "string"
    ? { body: value.body, html: !!value.html }
    : undefined;
}

type Place = {
  /** The object or list that holds the value. */
  parent: unknown;
  key: string;
  value: unknown;
  /** The items passed on the way, outermost first. */
  items: Holder[];
};
/** Finds what a path leads to. Acts, chapters and scenes may have moved. */
function locate(p: Project, path: readonly string[]): Place | undefined {
  let at: unknown = p,
    parent: unknown,
    key = "";
  const items: Holder[] = [];
  let rest = path;
  if (path[0] === "acts" && path[1]?.startsWith("#")) {
    const target = path[1].slice(1);
    const lists: unknown[][] = [
      p.acts,
      ...p.acts.map((a) => a.chapters),
      ...p.acts.flatMap((a) => a.chapters.map((c) => c.scenes)),
    ];
    parent = lists.find((l) => l.some((x) => (x as Holder).id === target));
    if (!parent) return;
    key = path[1];
    at = (parent as Holder[]).find((x) => x.id === target);
    items.push(at as Holder);
    rest = path.slice(2);
  }
  for (const step of rest) {
    parent = at;
    key = step;
    if (Array.isArray(at)) {
      at = at.find((x) => plain(x) && "#" + x.id === step);
      if (!at) return;
      items.push(at as Holder);
    } else if (plain(at)) at = Object.hasOwn(at, step) ? at[step] : undefined;
    else return;
  }
  return { parent, key, value: at, items };
}

const paragraphs = (text: string) =>
  text
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => "<p>" + encodeText(line) + "</p>")
    .join("");
const inFormat = (text: Text, html: boolean) =>
  text.html === html
    ? text.body
    : html
      ? paragraphs(text.body)
      : plainOf(text.body, true).trim();

/** Where the passage is now: the blocks around it, and the passage itself. */
function passage(place: Place, conflict: Conflict) {
  const html = !!(place.parent as Holder).html && place.key === "body";
  const now = String(place.value ?? "");
  const theirs = textOf(read(conflict.theirs)) ?? { body: "", html };
  const blocks = blocksOf(now, html) ?? [now];
  const wanted = theirs.body
    ? (blocksOf(theirs.body, theirs.html) ?? [theirs.body])
    : [];
  const clean = (x?: string) => x?.replace(/\n$/, "");
  const fits = (i: number) =>
    wanted.every((b, k) => clean(blocks[i + k]) === clean(b));
  let anchor = conflict.after
    ? blocks.findIndex((b) => clean(b) === clean(conflict.after)) + 1
    : 0;
  if (theirs.html !== html) anchor = 0;
  const lost = !!conflict.after && !anchor;
  let at = -1;
  if (wanted.length && theirs.html === html) {
    // Something can stand in between now. A short one, such as "Yes.", may be
    // another paragraph with the same words.
    const places = blocks.flatMap((_, i) => (fits(i) ? [i] : []));
    const long = plainOf(theirs.body, html).length > 30;
    if (!lost && fits(anchor)) at = anchor;
    else if (places.length === 1 && (lost || long)) at = places[0];
  } else if (!wanted.length && !lost) at = anchor;
  return {
    html,
    blocks,
    /** What stands there now, or the whole text if the place is lost. */
    now:
      at >= 0
        ? theirs.body
        : lost
          ? now
          : join(blocks.slice(anchor, anchor + (wanted.length || 1)), html),
    /** Their version is still there, unchanged. */
    found: at >= 0,
    from: at >= 0 ? at : lost || !anchor ? blocks.length : anchor,
    count: at >= 0 ? wanted.length : 0,
  };
}
function join(blocks: string[], html: boolean) {
  if (html) return blocks.join("");
  return blocks
    .map((b, i) => (i < blocks.length - 1 && !b.endsWith("\n") ? b + "\n" : b))
    .join("");
}

/** Fields that hold a choice, a name of something else or a date. */
const chosen = new Set(
  (
    "scene status location parent category target character kind deadline " +
    "image key language at entry npc place line other due start"
  ).split(" "),
);
const notWords = /^(?:media:|data:|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$)/i;
/** Whether a question is about words, so that both versions can be kept. */
function aboutWords({ kind, mine, theirs }: Conflict, field: string) {
  if (kind === "passage") return true;
  if (kind !== "value" || chosen.has(field)) return false;
  const texts = [mine, theirs].map(read).filter((x) => x !== undefined);
  return (
    texts.length > 0 &&
    texts.every((x) =>
      typeof x === "string"
        ? !notWords.test(x)
        : field === "body" && !!textOf(x),
    )
  );
}
/** What the project has now in the place of a question. */
function current(p: Project, place: Place, conflict: Conflict): unknown {
  const { parent, key, value } = place;
  if (conflict.kind === "passage") {
    const { now, html } = passage(place, conflict);
    return { body: now, html };
  }
  if (conflict.kind === "order")
    return Array.isArray(value)
      ? value.map((x) => (x as Holder).id)
      : (
          p.acts.find((a) => a.chapters === parent) ??
          p.acts.flatMap((a) => a.chapters).find((c) => c.scenes === parent)
        )?.id;
  // The text of a scene goes with its format.
  return key === "body" && plain(read(conflict.theirs ?? conflict.mine))
    ? { body: String(value ?? ""), html: !!(parent as Holder).html }
    : value;
}
/** Whether somebody went on changing it since the question came up. */
function changedSince(p: Project, place: Place, conflict: Conflict) {
  if (conflict.kind === "passage") return !passage(place, conflict).found;
  return (
    conflict.kind === "value" &&
    !same(current(p, place, conflict), read(conflict.theirs))
  );
}

/** Whether the project still has what a question is about. */
export const open = (p: Project, c: Conflict) => !!locate(p, c.path);

/**
 * Carries out a decision and removes the question. Changes `p`. Returns why
 * that is not possible, or nothing.
 */
export function decide(
  p: Project,
  key: string,
  choice: Choice,
): string | undefined {
  const conflict = p.conflicts?.find((c) => c.id === key);
  if (!conflict) return;
  const failed = settle(p, conflict, choice);
  if (failed) return failed;
  p.acts = uniqueNotes(p.acts);
  p.conflicts = p.conflicts!.filter((c) => c.id !== key);
  if (!p.conflicts.length) delete p.conflicts;
}
function settle(p: Project, conflict: Conflict, choice: Choice) {
  const place = locate(p, conflict.path);
  if (!place) return;
  const { kind } = conflict,
    { parent, key } = place;
  if (kind === "deleted") {
    const mine = conflict.mine !== undefined;
    // Only the side without the item asked to delete it.
    if (choice === "both" || (choice === "mine") === mine) return;
    return remove(p, place);
  }
  if (choice === "theirs") return;
  const mine = read(conflict.mine);
  if (kind === "order") {
    if (typeof mine === "string") move(p, conflict.path[1].slice(1), mine);
    else if (Array.isArray(mine) && Array.isArray(place.value))
      reorder(place.value as Holder[], mine.map(String));
    return;
  }
  if (!plain(parent)) return;
  if (kind === "passage") {
    const { html, blocks, from, count } = passage(place, conflict);
    const text =
      typeof choice === "object"
        ? { body: choice.text, html: false }
        : (textOf(mine) ?? { body: "", html });
    const next = inFormat(text, html);
    const keep = choice === "both" ? blocks.slice(from, from + count) : [];
    parent[key] = join(
      [
        ...blocks.slice(0, from),
        ...keep,
        ...(next ? [next] : []),
        ...blocks.slice(from + count),
      ],
      html,
    );
    return;
  }
  // What was written since then is nowhere else, so words are only added to it.
  const add =
    aboutWords(conflict, key) &&
    (choice === "both" || changedSince(p, place, conflict));
  const whole = plain(mine) || plain(read(conflict.theirs));
  if (key === "body" && whole) {
    // The whole text of a scene, with its format.
    const old: Text = { body: String(parent.body ?? ""), html: !!parent.html };
    const text =
      typeof choice === "object"
        ? { body: paragraphs(choice.text), html: true }
        : (textOf(mine) ?? { body: "", html: old.html });
    if (add && same(old, text)) return;
    parent.body = add ? inFormat(old, true) + inFormat(text, true) : text.body;
    parent.html = add || text.html;
    return;
  }
  const before = parent[key];
  if (add) {
    const parts = [before, typeof choice === "object" ? choice.text : mine];
    // A title is one line.
    parent[key] = [...new Set(parts)]
      .filter(Boolean)
      .join(key === "title" || key === "name" ? " / " : "\n");
  } else if (typeof choice === "object") parent[key] = choice.text;
  else if (mine === undefined) delete parent[key];
  else parent[key] = mine;
  if (key === "dependsOn" && circular(outline(p).map((r) => r.scene))) {
    parent[key] = before;
    return "These scenes would wait for each other. Change the other scene first.";
  }
}
function remove(p: Project, { parent, key, items }: Place) {
  if (!Array.isArray(parent)) {
    if (plain(parent)) delete parent[key];
    return;
  }
  const target = items.at(-1)!.id!;
  if (items.length > 1 || !discard(p, target)) {
    const at = parent.findIndex((x) => x.id === target);
    if (at >= 0) parent.splice(at, 1);
  }
  fill(p);
}
function move(p: Project, target: string, to: string) {
  const lists = [
    ...p.acts.map((a) => ({ id: a.id, list: a.chapters as Holder[] })),
    ...p.acts.flatMap((a) =>
      a.chapters.map((c) => ({ id: c.id, list: c.scenes as Holder[] })),
    ),
  ];
  const from = lists.find((l) => l.list.some((x) => x.id === target)),
    dest = lists.find((l) => l.id === to);
  if (!from || !dest || from === dest) return;
  // A scene can't go into an act, nor a chapter into a chapter.
  const kind = (l: { list: Holder[] }) =>
    l.list[0] && "chapters" in l.list[0]
      ? "act"
      : l.list[0] && "scenes" in l.list[0]
        ? "chapter"
        : "scene";
  if (kind(from) !== kind(dest)) return;
  const at = from.list.findIndex((x) => x.id === target);
  dest.list.push(...from.list.splice(at, 1));
  fill(p);
}
/** Puts the items someone sorted in their order. Others keep their place. */
function reorder(list: Holder[], ids: string[]) {
  const place = new Map(ids.map((x, i) => [x, i]));
  const known = list
    .filter((x) => place.has(x.id!))
    .sort((a, b) => place.get(a.id!)! - place.get(b.id!)!);
  list.forEach((x, i) => {
    if (place.has(x.id!)) list[i] = known.shift()!;
  });
}

// What the panel shows

export type Question = {
  id: string;
  kind: Conflict["kind"];
  /** The scene, entry or other item, for example `Scene “Arrival”`. */
  item: string;
  field: string;
  /** Texts to compare. Undefined means there is none. */
  base?: string;
  mine?: string;
  /** What the project has now. */
  theirs?: string;
  /** Only the formatting differs, so the texts look the same. */
  formatting: boolean;
  /** Somebody changed it again since the question came up. */
  moved: boolean;
  /** Then words can only be added, so nothing newer is lost. */
  adds: boolean;
  /** The text can be written anew here. */
  editable: boolean;
  both: boolean;
  author: string;
  date: string;
  /** The scene to open, if it is about one. */
  scene?: string;
  /** What each side did with a deleted item. */
  deletedBy?: "mine" | "theirs";
};
const kinds: Record<string, string> = {
  entries: "Codex entry",
  snippets: "Snippet",
  chats: "Chat",
  lines: "Dialogue line",
  quests: "Quest",
  variables: "Variable",
  scenarios: "Test",
  events: "Event",
  promises: "Thread",
  structures: "Structure",
  templates: "Template",
  categories: "Category",
  assistants: "Assistant",
  prompts: "Prompt",
  maps: "Map",
  comments: "Comment",
  drafts: "Draft",
  choices: "Choice",
};
const fields: Record<string, string> = {
  body: "Text",
  html: "Text",
  title: "Title",
  acts: "Order of acts",
  chapters: "Order of chapters",
  scenes: "Order of scenes",
  totalTarget: "Manuscript target",
  goal: "Daily goal",
  dependsOn: "Scenes it depends on",
  cast: "Characters in the scene",
  scene: "Scene",
  tracking: "Tracked changes",
  imageId: "Picture",
  portrait: "Picture",
};
const words = (key: string) => {
  const text = key.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
};
/** An act, chapter or scene with its number, since many have no title. */
function numbered(p: Project, item: Holder) {
  if ("chapters" in item)
    return "Act " + (p.acts.findIndex((a) => a.id === item.id) + 1);
  const chapter = "scenes" in item;
  const row = outline(p).find(
    (r) => (chapter ? r.chapter : r.scene).id === item.id,
  );
  if (!row) return chapter ? "Chapter" : "Scene";
  return chapter ? "Chapter " + row.n : "Scene " + row.n + "." + (row.si + 1);
}
const quoted = (kind: string, title: unknown) =>
  typeof title === "string" && title.trim()
    ? kind + " “" + title.trim().slice(0, 80) + "”"
    : kind;

/** A question in the words of the panel. */
export function describe(p: Project, conflict: Conflict): Question {
  const place = locate(p, conflict.path);
  const path = conflict.path;
  const outlined = path[0] === "acts" && !!path[1];
  const [first, ...inner] = place?.items ?? [];
  const names = new Map<string, string>();
  const nameOf = (x: string) => {
    if (!names.size) {
      for (const e of p.entries) names.set(e.id, e.title);
      for (const a of p.acts) {
        names.set(a.id, a.title || "Untitled act");
        for (const c of a.chapters) {
          names.set(c.id, c.title || "Untitled chapter");
          for (const s of c.scenes)
            names.set(s.id, s.title || "Untitled scene");
        }
      }
    }
    return names.get(x);
  };
  const lists = path.filter((x) => !x.startsWith("#"));
  let item = "Project";
  if (first)
    item = outlined
      ? quoted(numbered(p, first), first.title)
      : quoted(
          kinds[path[path.findIndex((x) => x.startsWith("#")) - 1]] ??
            words(lists[0] ?? ""),
          first.title ?? first.text ?? first.name,
        );
  else if (path[0] === "game") item = "Game";
  const steps = place?.items.length
    ? path.slice(path.lastIndexOf("#" + first!.id) + 1)
    : path;
  const last = [...steps].reverse().find((x) => !x.startsWith("#")) ?? "";
  let field =
    conflict.kind === "order" && !steps.length
      ? "Place in the outline"
      : (fields[last] ??
        (path[0] === "entries" && last === "body"
          ? "Description"
          : words(last)));
  if (path[0] === "entries" && last === "body") field = "Description";
  if (path[0] === "entries" && !steps.length) field = "";
  if (inner.length) {
    const group = steps.find((x) => !x.startsWith("#"))!;
    field =
      quoted(kinds[group] ?? words(group), inner[0].title ?? inner[0].name) +
      (last !== group ? " · " + field : "");
  }
  const show = (value: unknown): string | undefined => {
    if (value === undefined || value === null) return;
    const text = textOf(value);
    if (text) {
      if (/^(media:|data:)/.test(text.body)) return "A file";
      return typeof value === "string"
        ? (nameOf(value) ?? value)
        : (text.html ? wordsWithNotes(text.body) : text.body).trim();
    }
    if (typeof value === "boolean") return value ? "Yes" : "No";
    if (Array.isArray(value) && value.every((x) => typeof x === "string"))
      return value
        .map((x) => nameOf(x) ?? x)
        .join(conflict.kind === "order" ? "\n" : ", ");
    return typeof value === "object"
      ? JSON.stringify(value, null, 1).slice(0, 4000)
      : String(value);
  };
  const mine = show(read(conflict.mine)),
    theirs = show(
      place && conflict.kind !== "deleted"
        ? current(p, place, conflict)
        : read(conflict.theirs),
    );
  const texts = aboutWords(conflict, last),
    moved = !!place && changedSince(p, place, conflict);
  const scene =
    outlined && first && !("scenes" in first) && !("chapters" in first)
      ? first.id
      : undefined;
  return {
    id: conflict.id,
    kind: conflict.kind,
    item,
    field: conflict.kind === "deleted" && !inner.length ? "" : field,
    base: show(read(conflict.base)),
    mine,
    theirs,
    formatting:
      conflict.kind !== "deleted" &&
      conflict.kind !== "order" &&
      mine === theirs,
    moved,
    adds: moved && texts,
    // Plain text would leave out the footnotes and pictures of a passage.
    editable:
      texts &&
      ![conflict.mine, conflict.theirs].some(
        (x) => x && /data-footnote|<figure/.test(x),
      ),
    both: texts && last !== "title" && !!mine && !!theirs,
    author: conflict.author,
    date: conflict.date,
    scene,
    deletedBy:
      conflict.kind === "deleted"
        ? conflict.mine === undefined
          ? "mine"
          : "theirs"
        : undefined,
  };
}

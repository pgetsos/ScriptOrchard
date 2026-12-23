import {
  aboutWords,
  changedSince,
  current,
  locate,
  read,
  textOf,
  type Holder,
} from "./conflicts.ts";
import { defaultCategories } from "./categories.ts";
import { english, message, type Say } from "./message.ts";
import { outline, type Conflict, type Project } from "./model.ts";
import { wordsWithNotes } from "./noteParts.ts";

// A question of conflicts.ts in the words of the panel that asks it.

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
// i18n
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
  fields: "Field",
  knowledge: "Learned fact",
  progression: "Turning point",
  relations: "Relationship",
  connections: "Relationship",
  replies: "Reply",
  steps: "Step",
};
// i18n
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
  author: "Author",
  language: "Language",
  publishing: "Publishing",
  tension: "Tension",
  emotion: "Emotion",
  summary: "Summary",
  status: "Status",
  labels: "Labels",
  location: "Location",
  threads: "Threads",
  beats: "Beats",
  target: "Target",
  recap: "Recap",
  category: "Category",
  tags: "Tags",
  aliases: "Aliases",
  always: "Always",
  manual: "Manual",
  shared: "Shared",
  voice: "Voice",
  parent: "Parent",
  name: "Name",
  value: "Value",
  description: "Description",
  pinned: "Pinned",
  date: "Date",
  contact: "Contact",
  copyright: "Copyright",
  dedication: "Dedication",
  epigraph: "Epigraph",
  acknowledgements: "Acknowledgements",
  about: "About",
  credit: "Credit",
  source: "Source",
  cover: "Cover",
  setup: "Setup",
  payoff: "Payoff",
  due: "Due",
  track: "Track",
  when: "When",
  kind: "Kind",
  note: "Note",
  glossary: "Glossary",
  dictionary: "Dictionary",
  deadline: "Deadline",
  speaker: "Speaker",
  character: "Character",
  direction: "Direction",
  trigger: "Trigger",
  animation: "Animation",
  cue: "Cue",
  key: "Key",
  consequence: "Consequence",
  objectives: "Objectives",
  requirements: "Requirements",
  rewards: "Rewards",
  text: "Text",
  quest: "Quest",
  conditions: "Conditions",
  effects: "Effects",
  choices: "Choices",
  comments: "Comments",
  translations: "Translations",
  alsoBy: "Also by",
  proofLanguages: "Proof languages",
};
/** Any other field, as the project calls it. */
const words = (key: string) => {
  const text = key.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
};
/** An act, chapter or scene with its number, since many have no title. */
function numbered(p: Project, item: Holder) {
  if ("chapters" in item)
    return message("Act {n}", {
      n: String(p.acts.findIndex((a) => a.id === item.id) + 1),
    });
  const chapter = "scenes" in item;
  const row = outline(p).find(
    (r) => (chapter ? r.chapter : r.scene).id === item.id,
  );
  if (!row) return message(chapter ? "Chapter" : "Scene");
  return chapter
    ? message("Chapter {n}", { n: String(row.n) })
    : message("Scene {n}", { n: row.n + "." + (row.si + 1) });
}

/** A question in the words of the panel. */
export function describe(
  p: Project,
  conflict: Conflict,
  say: Say = english,
): Question {
  const quoted = (kind: string, title: unknown) =>
    typeof title === "string" && title.trim()
      ? say(
          message("{kind} “{title}”", {
            kind,
            title: title.trim().slice(0, 80),
          }),
        )
      : kind;
  const place = locate(p, conflict.path);
  const path = conflict.path;
  const outlined = path[0] === "acts" && !!path[1];
  const [first, ...inner] = place?.items ?? [];
  const names = new Map<string, string>();
  const nameOf = (x: string) => {
    if (!names.size) {
      for (const e of p.entries) names.set(e.id, e.title);
      for (const a of p.acts) {
        names.set(a.id, a.title || say(message("Untitled act")));
        for (const c of a.chapters) {
          names.set(c.id, c.title || say(message("Untitled chapter")));
          for (const s of c.scenes)
            names.set(s.id, s.title || say(message("Untitled scene")));
        }
      }
    }
    return names.get(x);
  };
  const lists = path.filter((x) => !x.startsWith("#"));
  let item = say(message("Project"));
  if (first)
    item = outlined
      ? quoted(say(numbered(p, first)), first.title)
      : quoted(
          say(
            message(
              kinds[path[path.findIndex((x) => x.startsWith("#")) - 1]] ??
                words(lists[0] ?? ""),
            ),
          ),
          first.title ?? first.text ?? first.name,
        );
  else if (path[0] === "game") item = say(message("Game"));
  const steps = place?.items.length
    ? path.slice(path.lastIndexOf("#" + first!.id) + 1)
    : path;
  const last = [...steps].reverse().find((x) => !x.startsWith("#")) ?? "";
  let field = say(
    conflict.kind === "order" && !steps.length
      ? message("Place in the outline")
      : path[0] === "entries" && last === "body"
        ? message("Description")
        : message(fields[last] ?? words(last)),
  );
  if (path[0] === "entries" && !steps.length) field = "";
  if (inner.length) {
    const group = steps.find((x) => !x.startsWith("#"))!;
    field =
      quoted(
        say(message(kinds[group] ?? words(group))),
        inner[0].title ?? inner[0].name,
      ) + (last !== group ? " · " + field : "");
  }
  const show = (value: unknown): string | undefined => {
    if (value === undefined || value === null) return;
    const text = textOf(value);
    if (text) {
      if (/^(media:|data:)/.test(text.body)) return say(message("A file"));
      // These are saved in English.
      if (
        last === "status" ||
        (last === "category" && defaultCategories.includes(text.body))
      )
        return say(message(text.body));
      return typeof value === "string"
        ? (nameOf(value) ?? value)
        : (text.html ? wordsWithNotes(text.body) : text.body).trim();
    }
    if (typeof value === "boolean") return say(message(value ? "Yes" : "No"));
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

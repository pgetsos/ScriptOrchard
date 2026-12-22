import type { Project, Scene } from "./model.ts";
import {
  blockTags,
  decodeEntities,
  noteId,
  noteScan,
  scanHtml,
} from "./text.ts";

// Scene HTML comes from people's browsers, from imports and from other tools.
// Only what the editor can make of it is stored. Whatever the editor writes
// itself comes back unchanged, character for character: a save that changed
// it would look like somebody else's edit.
//
// A new kind of formatting in src/Writing.tsx needs its tag or attribute here.

const inline =
  "a b br cite code del em i img ins kbd mark s small span strike strong sub sup tt u wbr";
const tags = new Set([
  ...blockTags,
  ...inline.split(" "),
  "caption",
  "col",
  "colgroup",
]);
/** What is inside these is not text of the scene, so it goes with them. */
const dropped = new Set([
  "audio",
  "button",
  "canvas",
  "head",
  "iframe",
  "math",
  "noembed",
  "noframes",
  "noscript",
  "object",
  "select",
  "svg",
  "template",
  "textarea",
  "title",
  "video",
  "xmp",
]);

const whole = /^\d{1,9}$/,
  name = /^[^<>]{1,300}$/;
const position = /^(?:left|center|right|justify)$/;
const everywhere: Record<string, RegExp> = {
  dir: /^(?:ltr|rtl|auto)$/,
  lang: /^[a-z]{2,3}(?:-[a-z0-9]{1,8}){0,4}$/i,
  hidden: /^(?:|hidden)$/,
};
const cell = {
  colspan: whole,
  rowspan: whole,
  colwidth: /^\d{1,5}(?:,\d{1,5}){0,50}$/,
  align: position,
};
const tracked = { cite: name, datetime: name, title: name };
const attributes: Record<string, Record<string, RegExp>> = {
  // The scheme is checked after decoding, so "&#106;avascript:" is refused too.
  // A class is not kept: it could borrow the look or place of a button.
  a: {
    href: /^https?:\/\/./i,
    target: /^[\w-]{1,50}$/,
    rel: /^[\w .:-]{0,200}$/,
    title: /^/,
  },
  code: { class: /^language-[^\s<>]{1,100}$/ },
  colgroup: { span: whole },
  del: tracked,
  // A picture with its caption. The width is a percentage of the text's.
  figure: {
    "data-width": /^(?:[1-9]\d|100)$/,
    "data-align": /^(?:left|center|right)$/,
  },
  img: {
    src: /^\/api\/media\/[A-Za-z0-9-]{8,64}$/,
    alt: /^[^<>]{0,2000}$/,
    width: whole,
    height: whole,
  },
  ins: tracked,
  li: { value: whole },
  ol: { start: /^-?\d{1,9}$/, type: /^[1aAiI]$/ },
  p: { align: position },
  span: {
    "data-codex": name,
    "data-entry": name,
    "data-footnote": noteId,
    class: /^reference$/,
  },
  td: cell,
  th: cell,
};
for (const level of "123456") attributes["h" + level] = attributes.p;

const styles: Record<string, RegExp> = {
  "text-align": position,
  width: /^\d{1,5}(?:\.\d{1,4})?(?:px|%)$/,
  "min-width": /^\d{1,5}(?:\.\d{1,4})?(?:px|%)$/,
  "font-weight": /^(?:bold|normal|[1-9]00)$/,
  "font-style": /^(?:italic|normal)$/,
  "text-decoration": /^(?:underline|line-through)$/,
  // Hidden text must not appear because its style went.
  display: /^none$/i,
  visibility: /^hidden$/i,
};
/** The declarations that are allowed, or the same text if all are. */
function cleanStyle(css: string) {
  if (css.length > 2000) return "";
  const parts = css.split(";").filter((part) => part.trim());
  const good = parts.filter((part) => {
    const at = part.indexOf(":"),
      key = part.slice(0, at).trim().toLowerCase();
    return (
      Object.hasOwn(styles, key) && styles[key].test(part.slice(at + 1).trim())
    );
  });
  return good.length === parts.length
    ? css
    : good.map((x) => x.trim()).join("; ");
}

const attribute =
  /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/y;
const escape = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

/**
 * An opening tag with the attributes that are allowed, or "" without it. Inside
 * a footnote no other one starts.
 */
function cleanTag(tag: string, source: string, note: boolean) {
  const plain = "<" + tag;
  if (source === plain + ">") return tag === "img" ? "" : source;
  const known = Object.hasOwn(attributes, tag) ? attributes[tag] : undefined;
  const kept: string[] = [],
    seen = new Set<string>();
  // The tag as written is fine as long as nothing in it had to go.
  let intact = source.startsWith(plain),
    at = plain.length;
  const end = source.length - (source.endsWith("/>") ? 2 : 1);
  let spaced = false;
  while (at < end) {
    if (/\s/.test(source[at])) {
      spaced = true;
      at++;
      continue;
    }
    attribute.lastIndex = at;
    const m = attribute.exec(source);
    if (!spaced || !m) intact = false;
    spaced = false;
    if (!m || attribute.lastIndex > end) {
      intact = false;
      at++;
      continue;
    }
    at = attribute.lastIndex;
    const key = m[1].toLowerCase(),
      value = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
    const rule =
      known && Object.hasOwn(known, key) && !(note && key === "data-footnote")
        ? known[key]
        : Object.hasOwn(everywhere, key)
          ? everywhere[key]
          : undefined;
    const result =
      key === "style" ? cleanStyle(value) : rule?.test(value) ? value : null;
    if (seen.has(key) || result === null || (key === "style" && !result)) {
      intact = false;
      continue;
    }
    seen.add(key);
    if (result !== value || m[4] !== undefined || key !== m[1]) intact = false;
    kept.push(" " + key + '="' + escape(result) + '"');
  }
  if (tag === "img" && !seen.has("src")) return "";
  return intact ? source : plain + kept.join("") + ">";
}

/**
 * Scene HTML with only the tags and attributes the editor knows. Text stays,
 * also inside tags that go. Takes time in proportion to the length, whatever
 * the input is.
 */
export function cleanHtml(html: string) {
  if (!html.includes("<")) return html;
  const out: string[] = [];
  // Where an element that goes with its content started. One that is never
  // closed loses only its tag, or a stray "<svg>" would delete a chapter.
  let open:
    { tag: string; depth: number; at: number; note: object } | undefined;
  // A footnote holds a line of text: no blocks, no pictures, no other note.
  const note = noteScan();
  scanHtml(
    html,
    (text) => out.push(text.replaceAll("<", "&lt;")),
    (tag, closing, source) => {
      if (dropped.has(tag)) {
        if (!open) {
          if (!closing && !source.endsWith("/>"))
            open = { tag, depth: 1, at: out.length, note: { ...note } };
        } else if (open.tag === tag) {
          open.depth += closing ? -1 : source.endsWith("/>") ? 0 : 1;
          if (!open.depth) {
            out.length = open.at;
            Object.assign(note, open.note);
            open = undefined;
          }
        }
        return;
      }
      if (!tags.has(tag) || (note.id && tag === "img")) return;
      const clean = closing
        ? "</" + tag + ">"
        : cleanTag(tag, source, !!note.id);
      const cut = note.see(tag, closing, clean);
      if (cut) out.push("</span>".repeat(cut));
      out.push(clean);
    },
  );
  if (note.id) out.push("</span>".repeat(note.depth));
  const result = out.join("");
  return result === html ? html : result;
}

type Text = { body: string; html: boolean };
type Act = Project["acts"][number];
type Chapter = Act["chapters"][number];

/** Every place of a scene that holds text. */
const textsOf = (scene: Scene): Text[] => [
  scene,
  ...(scene.tracking ? [scene.tracking] : []),
  ...(scene.drafts ?? []),
];
/** All scenes of a project by id, also those in the trash. */
export function scenesById(project: Project) {
  const found = new Map<string, Scene>();
  const add = (chapters: Chapter[]) => {
    for (const { scenes } of chapters)
      for (const scene of scenes) found.set(scene.id, scene);
  };
  for (const { item } of project.trash ?? [])
    if ("chapters" in item) add(item.chapters);
    else if ("scenes" in item) add([item]);
    else if ("html" in item) found.set(item.id, item);
  for (const act of project.acts) add(act.chapters);
  return found;
}
/** Changes the items of a list, or returns the same list. */
function each<T>(items: T[], change: (item: T) => T) {
  const next = items.map(change);
  return next.some((x, i) => x !== items[i]) ? next : items;
}

/**
 * A project with every scene changed, also those in the trash. What did not
 * change stays the same object, up to the project itself.
 */
export function mapScenes(
  project: Project,
  scene: (scene: Scene) => Scene,
): Project {
  const chapter = (x: Chapter): Chapter => {
    const scenes = each(x.scenes, scene);
    return scenes === x.scenes ? x : { ...x, scenes };
  };
  const act = (x: Act): Act => {
    const chapters = each(x.chapters, chapter);
    return chapters === x.chapters ? x : { ...x, chapters };
  };
  const acts = each(project.acts, act);
  const trash =
    project.trash &&
    each(project.trash, (x) => {
      const { item } = x;
      const next =
        "chapters" in item
          ? act(item)
          : "scenes" in item
            ? chapter(item)
            : "html" in item
              ? scene(item)
              : item;
      return next === item ? x : { ...x, item: next };
    });
  return acts === project.acts && trash === project.trash
    ? project
    : { ...project, acts, trash };
}

/**
 * A project with clean scene HTML, in scenes, their drafts and the trash.
 * Text that `stored` already holds in the same scene is left alone. Returns
 * the same object when there is nothing to change.
 */
export function cleanProject(project: Project, stored?: Project): Project {
  const before = stored && scenesById(stored);
  const scene = (x: Scene): Scene => {
    const old = before?.get(x.id);
    if (old === x) return x;
    // Only what was HTML before: plain text can become HTML in this save.
    const known = old
      ? textsOf(old).flatMap((text) => (text.html ? [text.body] : []))
      : [];
    const clean = <T extends Text>(part: T): T => {
      if (!part.html || known.includes(part.body)) return part;
      const body = cleanHtml(part.body);
      return body === part.body ? part : { ...part, body };
    };
    const next = clean(x),
      tracking = x.tracking && clean(x.tracking),
      drafts = x.drafts && each(x.drafts, clean);
    return tracking === x.tracking && drafts === x.drafts
      ? next
      : { ...next, tracking, drafts };
  };
  return mapScenes(project, scene);
}

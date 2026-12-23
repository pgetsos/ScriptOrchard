// Twine stories, as Twee text or as the HTML that Twine saves. Passages become
// lines and links become choices. Code of the story formats isn't understood:
// it is taken out of the text and listed.
import { decodeText } from "../encodings.ts";
import { choice, line } from "../game.ts";
import { message, type Say } from "../message.ts";
import type { Game, Line } from "../model.ts";
import { plain } from "../translation/units.ts";
import { Losses, type Loss } from "./plan.ts";

export const largestStory = 32 * 1024 * 1024;
const mostPassages = 20_000,
  mostLinks = 200_000;

type Passage = {
  name: string;
  tags: string[];
  text: string;
  at?: { x: number; y: number };
};
type Story = { title: string; start: string; passages: Passage[] };

const named: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
};
/** Character codes as text. Unknown ones stay as they are. */
const decode = (text: string) =>
  text.replace(
    /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-z]{2,4}));/g,
    (all, ten?: string, hex?: string, name?: string) => {
      if (name) return named[name] ?? all;
      const n = ten ? Number(ten) : parseInt(hex!, 16);
      return n > 0 && n < 0x110000 && (n < 0xd800 || n > 0xdfff)
        ? String.fromCodePoint(n)
        : all;
    },
  );
function place(text: unknown) {
  const m =
    typeof text === "string" &&
    /^\s*(\d{1,7})(?:\.\d{1,20})?,\s*(\d{1,7})(?:\.\d{1,20})?\s*$/.exec(text);
  return m ? { x: Number(m[1]), y: Number(m[2]) } : undefined;
}

/** The tag that starts here, with its attributes. */
function openTag(source: string, from: number) {
  const values = new Map<string, string>();
  const part = /\s*(?:([\w-]{1,60})(?:="([^"]*)"|='([^']*)')?|(>))/y;
  part.lastIndex = from;
  for (let m; (m = part.exec(source));) {
    if (m[4]) return { values, end: part.lastIndex };
    if (values.size > 100) break;
    values.set(m[1], decode(m[2] ?? m[3] ?? ""));
  }
  throw Error("This Twine story is damaged, so it can’t be read.");
}
function fromHtml(source: string, losses: Losses): Story {
  const open = "<tw-storydata",
    each = "<tw-passagedata",
    close = "</tw-passagedata>";
  const at = source.indexOf(open);
  const story = openTag(source, at + open.length);
  const next = source.indexOf(open, story.end);
  const until = next < 0 ? source.length : next;
  // An archive holds every story of the library.
  for (let i = next, n = 0; i >= 0 && n < 1000; n++) {
    const other = openTag(source, i + open.length);
    losses.add(
      message("The file holds more stories. Only the first is read, not these"),
      other.values.get("name") || losses.say(message("Untitled")),
    );
    i = source.indexOf(open, other.end);
  }
  const passages: Passage[] = [];
  let start = "";
  for (let i = source.indexOf(each, story.end); i >= 0 && i < until;) {
    const { values, end } = openTag(source, i + each.length);
    const stop = source.indexOf(close, end);
    if (stop < 0)
      throw Error("This Twine story is damaged, so it can’t be read.");
    const name = values.get("name") ?? "";
    if (values.get("pid") === story.values.get("startnode")) start = name;
    passages.push({
      name,
      tags: (values.get("tags") ?? "").split(/\s+/).filter(Boolean),
      text: decode(source.slice(end, stop)),
      at: place(values.get("position")),
    });
    tooMany(passages.length);
    i = source.indexOf(each, stop);
  }
  return { title: story.values.get("name") ?? "", start, passages };
}
function tooMany(n: number) {
  if (n > mostPassages)
    throw Error("This story has more than 20,000 passages.");
}

function fromTwee(source: string): Story {
  const passages: Passage[] = [];
  let title = "",
    start = "";
  let current: { passage: Passage; from: number } | undefined;
  const finish = (to: number) => {
    if (!current) return;
    const { passage, from } = current;
    passage.text = source.slice(from, to).trimEnd();
    if (passage.name === "StoryTitle") title = passage.text.trim();
    else if (passage.name === "StoryData")
      try {
        const data = JSON.parse(passage.text);
        if (typeof data?.start === "string") start = data.start;
      } catch {
        // Only the start is needed, and it has a default.
      }
    else passages.push(passage);
    tooMany(passages.length);
  };
  for (let at = 0; at >= 0 && at < source.length;) {
    const end = source.indexOf("\n", at);
    const to = end < 0 ? source.length : end;
    if (source.startsWith("::", at)) {
      finish(at);
      current = {
        passage: heading(source.slice(at + 2, Math.min(to, at + 5000))),
        from: Math.min(to + 1, source.length),
      };
    }
    at = end < 0 ? -1 : end + 1;
  }
  finish(source.length);
  if (!start && passages.some((p) => p.name === "Start")) start = "Start";
  return { title, start, passages };
}
/** "Name [tag tag] {"position":"100,200"}", with \ before signs in names. */
function heading(source: string): Passage {
  let name = "",
    at = 0;
  for (; at < source.length; at++) {
    if (source[at] === "\\" && at + 1 < source.length) name += source[++at];
    else if (source[at] === "[" || source[at] === "{") break;
    else name += source[at];
  }
  const rest = source.slice(at);
  const close = rest.startsWith("[") ? rest.indexOf("]") : -1;
  const tags =
    close < 0 ? [] : rest.slice(1, close).split(/\s+/).filter(Boolean);
  let data: { position?: unknown } | undefined;
  try {
    data = JSON.parse(rest.slice(close + 1));
  } catch {
    // Older files have no such data.
  }
  return { name: name.trim(), tags, text: "", at: place(data?.position) };
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
type Link = { text: string; to: string };
/** [[text|passage]], [[text->passage]], [[passage<-text]] or [[passage]]. */
function link(source: string): Link {
  // SugarCube takes assignments in a second pair of brackets.
  const inner = source.split("][")[0];
  const both = (at: number, size: number): [string, string] => [
    inner.slice(0, at),
    inner.slice(at + size),
  ];
  const bar = inner.lastIndexOf("|"),
    right = inner.lastIndexOf("->"),
    left = inner.indexOf("<-");
  const [text, to] =
    bar >= 0
      ? both(bar, 1)
      : right >= 0
        ? both(right, 2)
        : left >= 0
          ? (both(left, 2).reverse() as [string, string])
          : [inner, inner];
  const quoted = /^\s*(["'])([^\\]*)\1\s*$/.exec(text);
  return {
    text: oneLine(decode(quoted ? quoted[2] : text)),
    to: to.trim(),
  };
}
/** Splits a passage into its text, its links and code. */
function take(source: string) {
  const links: Link[] = [],
    code: string[] = [];
  let text = "";
  // Each kind of bracket is looked for once more only after one was found.
  const pairs = [
    { open: "[[", close: "]]" },
    { open: "<<", close: ">>" },
    { open: "/*", close: "*/" },
    { open: "<!--", close: "-->" },
  ].map((p) => ({ ...p, next: source.indexOf(p.open) }));
  let at = 0;
  for (;;) {
    let first: (typeof pairs)[number] | undefined;
    for (const p of pairs) {
      if (p.next >= 0 && p.next < at) p.next = source.indexOf(p.open, at);
      if (p.next >= 0 && (!first || p.next < first.next)) first = p;
    }
    if (!first) break;
    const from = first.next + first.open.length;
    const end = source.indexOf(first.close, from);
    if (end < 0) {
      // It never ends, so it is only text.
      first.next = -1;
      continue;
    }
    text += source.slice(at, first.next);
    const inside = source.slice(from, end);
    at = end + first.close.length;
    if (first.open === "[[") links.push(link(inside));
    else {
      // <<link [[text|passage]]>> and <<link "text" "passage">>
      const macro =
        first.open === "<<" &&
        /^(?:link|button)\s+(?:\[\[(.*)\]\]|"([^"\\]*)"\s+"([^"\\]*)")$/.exec(
          inside,
        );
      if (inside === "/link" || inside === "/button") continue;
      if (!macro) code.push(first.open + inside + first.close);
      else if (macro[1] !== undefined) links.push(link(macro[1]));
      else links.push({ text: oneLine(decode(macro[2])), to: macro[3] });
    }
  }
  text += source.slice(at);
  return { text, links, code };
}
const special =
  /^(Story(Init|Menu|Caption|Banner|Subtitle|Author|Share|Interface|Settings|DisplayTitle|LeftSidebar|RightSidebar|IncludeS?|Data|Title)|Passage(Ready|Done|Header|Footer)|MenuOptions|MenuStory|MenuShare)$/;
const codeTags = new Set(["script", "stylesheet", "widget", "init"]);
const clip = (text: string, most: number) =>
  text.length > most ? text.slice(0, most).trimEnd() + "…" : text;

export type TwineStory = {
  title: string;
  lines: Line[];
  /** What the lines don't have, by name. */
  losses: Loss[];
  /** Passages that begin with a name and a colon. */
  spoken: number;
};
/** Reads a file that somebody chose. It can hold anything. */
export function readTwine(
  bytes: Uint8Array,
  { speakers = false }: { speakers?: boolean } = {},
  say?: Say,
): TwineStory {
  if (bytes.length > largestStory) throw Error("Choose a file under 32 MiB.");
  const decoded = decodeText(bytes);
  if (!decoded) throw Error("This file holds no text, so it can’t be read.");
  const source = plainBreaks(decoded.text);
  const losses = new Losses(say);
  const html = source.includes("<tw-storydata");
  if (!html && !/^::/m.test(source))
    throw Error(
      "This is not a Twine story. Choose a Twee file or the HTML file that Twine saved.",
    );
  const story = html ? fromHtml(source, losses) : fromTwee(source);
  const kept = story.passages.filter((p) => {
    const code = special.test(p.name) || p.tags.some((t) => codeTags.has(t));
    if (code)
      losses.add(message("Left out, because they hold only code"), p.name);
    return !code;
  });
  if (!kept.length) throw Error("This story has no passages with text.");
  const lines = new Map<string, Line>();
  for (const p of kept) {
    if (lines.has(p.name)) {
      losses.add(
        message("Left out, because another passage has the same name"),
        p.name,
      );
      continue;
    }
    lines.set(p.name, line(""));
  }
  const linked = new Set<string>();
  const seen = new Set<string>();
  let count = 0,
    spoken = 0;
  for (const p of kept) {
    if (seen.has(p.name)) continue;
    seen.add(p.name);
    const l = lines.get(p.name)!;
    const { text, links, code } = take(p.text);
    l.text = plain(decode(text))
      .split("\n")
      .map((x) => x.trimEnd())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    const said = /^([^\s:][^:\n]{0,59}):[ \t]+(?=\S)/.exec(l.text);
    if (said) {
      spoken++;
      if (speakers) {
        l.speaker = said[1].trim();
        l.text = l.text.slice(said[0].length);
      }
    }
    if (p.at) l.position = p.at;
    count += links.length;
    if (count > mostLinks) throw Error("This story has too many links.");
    l.choices = links.map((x) => {
      const target = lines.get(x.to);
      if (!target)
        losses.add(
          message(
            "These links lead to no passage, so the conversation ends there",
          ),
          clip(p.name, 60) + " › " + clip(x.text, 60),
        );
      else linked.add(x.to);
      return { ...choice(), text: x.text, target: target?.id ?? "" };
    });
    // Moves the story on without a choice.
    if (links.length === 1 && links[0].text === "Continue")
      l.choices[0].auto = true;
    if (code.length)
      losses.add(
        message(
          "Code and comments are left out of these passages. Add the rules and effects by hand",
        ),
        clip(p.name, 60) +
          ": " +
          clip(code.join(" ").replace(/\s+/g, " "), 200),
      );
    if (/\((?:[a-z][a-z-]{1,30}|[a-z]):/i.test(l.text))
      losses.add(
        message(
          "This looks like code and is still in the text of these passages",
        ),
        clip(p.name, 60),
      );
  }
  const starts = [...lines].filter(
    ([name]) => name === story.start || !linked.has(name),
  );
  if (!starts.length) starts.push([...lines][0]);
  // The first line opens the game, so the start of the story goes first.
  starts.sort(
    ([a], [b]) => Number(b === story.start) - Number(a === story.start),
  );
  for (const [name, l] of starts) l.entry = clip(name.trim(), 100) || "start";
  const first = starts[0][1];
  return {
    title: clip(story.title.replace(/\s+/g, " ").trim(), 150),
    lines: [first, ...[...lines.values()].filter((l) => l !== first)],
    losses: losses.list(),
    spoken,
  };
}
const plainBreaks = (text: string) =>
  text.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");

/** Adds the lines to a game. Start names that are taken get a number. */
export function addStory(
  g: Game,
  story: Pick<TwineStory, "lines">,
  scene: string,
) {
  const taken = new Set(g.lines.map((l) => l.entry?.trim()));
  for (const l of story.lines) {
    l.scene = scene;
    if (l.entry) {
      const wanted = l.entry;
      for (let n = 2; taken.has(l.entry); n++) l.entry = wanted + " " + n;
      taken.add(l.entry);
    }
    g.lines.push(l);
  }
}

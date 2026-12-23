import { message } from "../message.ts";
import type { Plan, Part, Step } from "./plan.ts";
import { digits, lineLabel, print, type Style } from "./plan.ts";
import { sha256 } from "../sha256.ts";
import { attr, cdata } from "../translation/xml.ts";

// Twine stories in the SugarCube 2 format, the only one of its formats that
// needs no extra code for numbers, tests and effects.
const format = "SugarCube",
  formatVersion = "2.36.1";
const style: Style = {
  variable: (name) => "$" + name,
  room: (value) => Math.max(1e-9, 1e-12 * Math.abs(value)),
  number: digits,
};
const code = (c: string) => "&#" + c.charCodeAt(0) + ";";
/**
 * Text as SugarCube shows it: every sign that could mean something is a
 * character code. Common punctuation stays readable where it stands alone.
 */
const escape = (text: string) =>
  text
    .replace(/[\\`"#$%&*+/<=>@[\]^_{|}~]/g, code)
    .replace(/'(?=')|(?<=')'|-(?=-)|(?<=-)-/g, code)
    .replace(/^[!:]/gm, code);
/** SugarCube looks for the end of a macro in comments too. */
const note = (text: string) =>
  "/* " +
  text.replaceAll("*/", "* /").replaceAll("<<", "< <").replaceAll(">>", "> >") +
  " */";

function step(s: Step): string {
  if ("fail" in s)
    return `<<if ${print(s.fail, style)}>><<set $${s.name} to 2>><</if>>`;
  if (s.op === "set") return `<<set $${s.name} to ${digits(s.value)}>>`;
  const sign = s.value < 0 ? "-" : "+";
  return `<<set $${s.name} to $${s.name} ${sign} ${digits(Math.abs(s.value))}>>`;
}
/** Where a conversation goes when it is over. */
const end = "conversation_end";
type Passage = {
  name: string;
  text: string;
  tags: string[];
  at?: { x: number; y: number };
};
function part({ name, line, text, needs, options, notes }: Part): Passage {
  const speaker = line.speaker.replace(/\s+/g, " ").trim();
  const out = notes.map(note);
  if (text.length)
    out.push(escape((speaker ? speaker + ": " : "") + text.join("\n")));
  const links = options.flatMap((o) => {
    const text = o.auto ? "Continue" : escape(o.text);
    const steps = o.steps.map(step).join("");
    // Twine draws its arrows from the double brackets.
    const link = `<<link [["${text}"|${o.target || end}]]>>${steps}<</link>>`;
    return [
      ...o.notes.map(note),
      o.when === true ? link : `<<if ${print(o.when, style)}>>${link}<</if>>`,
    ];
  });
  const body = [...out, ...links].join("\n");
  return {
    name,
    text: needs === true ? body : `<<if ${print(needs, style)}>>${body}<</if>>`,
    tags: [],
    at: line.position,
  };
}
/** Goes to the first line that may start. */
function chain(ways: Plan["events"][number]["ways"]) {
  const until = ways.findIndex((w) => w.when === true);
  const tests = until < 0 ? ways : ways.slice(0, until);
  const go = (to: string) => `<<goto "${to}">>`;
  const last = until < 0 ? "" : go(ways[until].to);
  if (!tests.length) return last;
  const rows = tests.map(
    ({ when, to }, i) =>
      `<<${i ? "elseif" : "if"} ${print(when, style)}>>${go(to)}`,
  );
  return rows.join("") + (last && "<<else>>" + last) + "<</if>>";
}
function passages(plan: Plan): Passage[] {
  const ends = plan.parts.some((p) => p.options.some((o) => !o.target));
  return [
    {
      name: "StoryInit",
      tags: [],
      text: [
        ...plan.variables.flatMap((v) => [
          ...(v.title ? [note(v.title)] : []),
          `<<set $${v.name} to ${digits(v.initial)}>>`,
        ]),
        ...(plan.quests.length
          ? [note("Quests: 0 is open, 1 is done, 2 is failed.")]
          : []),
        ...plan.quests.flatMap((q) => [
          ...q.notes.map(note),
          `<<set $${q.name} to ${q.initial}>>`,
        ]),
        ...plan.schedule.map((s) => note("Schedule: " + s)),
      ].join("\n"),
    },
    ...plan.events.map((e) => ({
      name: e.name,
      tags: ["event"],
      text: chain(e.ways),
    })),
    ...plan.parts.map(part),
    ...(ends
      ? [{ name: end, tags: [], text: "The conversation ends here." }]
      : []),
  ];
}
/** The same story always gets the same number, as Twine wants. */
function ifid(plan: Plan) {
  const seed = plan.title + "\n" + (plan.parts[0]?.line.id ?? "");
  const hex = sha256(new TextEncoder().encode(seed)).toUpperCase();
  const variant = "89AB"[parseInt(hex[16], 16) % 4];
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    "4" + hex.slice(13, 16),
    variant + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join("-");
}
function prepare(plan: Plan) {
  for (const p of plan.parts)
    if (p.notes.length)
      plan.losses.add(
        message(
          "Kept as comments that the game can’t read: emotions, directions, cues and animations",
        ),
        lineLabel(p.line, plan.losses.say),
      );
  return {
    title: plan.title.replace(/\s+/g, " ").trim() || "Dialogue",
    start: plan.starts[0]?.name ?? "",
    // Rows of ten where nobody has placed the cards.
    list: passages(plan).map((p, i) => ({
      ...p,
      at: p.at
        ? { x: Math.round(p.at.x), y: Math.round(p.at.y) }
        : { x: 100 + (i % 10) * 150, y: 100 + Math.floor(i / 10) * 150 },
    })),
  };
}
/** Twee 3, the text format for Twine stories. */
export function writeTwee(plan: Plan) {
  const { title, start, list } = prepare(plan);
  const data = {
    ifid: ifid(plan),
    format,
    "format-version": formatVersion,
    ...(start ? { start } : {}),
  };
  const heading = ({ name, tags, at }: (typeof list)[number]) =>
    [
      ":: " + name,
      ...(tags.length ? [`[${tags.join(" ")}]`] : []),
      JSON.stringify({ position: `${at.x},${at.y}`, size: "100,100" }),
    ].join(" ");
  const all = [
    // A line that starts with two colons would be the next heading.
    ":: StoryTitle\n" + (title.startsWith("::") ? " " : "") + title,
    ":: StoryData\n" + JSON.stringify(data, null, 2),
    ...list.map((p) => heading(p) + "\n" + p.text),
  ];
  return all.join("\n\n") + "\n";
}
const attributes = (values: Record<string, string>) =>
  Object.entries(values)
    .map(([name, value]) => ` ${name}="${attr(value)}"`)
    .join("");
/** A story that Twine 2 imports. Twine adds the player when it publishes. */
export function writeTwineHtml(plan: Plan) {
  const { title, start, list } = prepare(plan);
  const first = list.findIndex((p) => p.name === start) + 1;
  const story = attributes({
    name: title,
    startnode: first ? String(first) : "",
    creator: "Script Orchard",
    "creator-version": "1",
    ifid: ifid(plan),
    zoom: "1",
    format,
    "format-version": formatVersion,
    options: "",
    tags: "",
  });
  const data = list.map((p, i) => {
    const about = attributes({
      pid: String(i + 1),
      name: p.name,
      tags: p.tags.join(" "),
      position: `${p.at.x},${p.at.y}`,
      size: "100,100",
    });
    return `<tw-passagedata${about}>${cdata(p.text)}</tw-passagedata>`;
  });
  return [
    "<!doctype html>",
    "<html>",
    '<head><meta charset="utf-8"><title>' + cdata(title) + "</title></head>",
    "<body>",
    "<tw-storydata" + story + " hidden>",
    '<style role="stylesheet" id="twine-user-stylesheet" type="text/twine-css"></style>',
    '<script role="script" id="twine-user-script" type="text/twine-javascript"></script>',
    ...data,
    "</tw-storydata>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

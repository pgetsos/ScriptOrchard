import { message } from "../message.ts";
import type { Plan, Part, Step } from "./plan.ts";
import {
  digits,
  lineLabel,
  print,
  roundedNumbers,
  type Style,
} from "./plan.ts";
import { hash } from "../voice.ts";

const style: Style = {
  variable: (name) => "$" + name,
  room: () => 0.0001,
  number: digits,
};
/** Text as Yarn shows it. */
const escape = (text: string) => text.replace(/[\\{}<>#/[\]]/g, "\\$&");
/**
 * Signs at the start of a line can mean an option or the end of a node. An
 * empty value in front of them shows nothing.
 */
const guarded = (text: string) =>
  /^(?:->|=>|===|---)/.test(text) ? '{""}' + escape(text) : escape(text);
const note = (text: string) => "// " + text;
/** Each line needs its own id, without spaces or signs. */
const tag = (id: string, n = 0) =>
  "#line:" +
  (/^[\w-]{1,80}$/.test(id) ? id : "x" + hash(id)) +
  (n ? "_" + (n + 1) : "");

function step(s: Step): string[] {
  if ("fail" in s)
    return [
      `<<if ${print(s.fail, style)}>>`,
      `    <<set $${s.name} to 2>>`,
      "<<endif>>",
    ];
  if (s.op === "set") return [`<<set $${s.name} to ${digits(s.value)}>>`];
  const sign = s.value < 0 ? "-" : "+";
  return [
    `<<set $${s.name} to $${s.name} ${sign} ${digits(Math.abs(s.value))}>>`,
  ];
}
const indent = (lines: string[]) => lines.map((x) => "    " + x);
const node = (title: string, headers: string[], body: string[]) => [
  "title: " + title,
  ...headers,
  "---",
  ...body,
  "===",
];
function part({ name, line, text, needs, options, notes }: Part, plan: Plan) {
  const { losses } = plan;
  const body = notes.map(note);
  if (needs !== true)
    body.push(
      `<<if ${print({ not: needs }, style)}>>`,
      "    <<stop>>",
      "<<endif>>",
    );
  const speaker = line.speaker.replace(/\s+/g, " ").trim();
  const said = speaker.replaceAll(":", "\u2236");
  if (said !== speaker)
    losses.add(
      message(
        "Speaker names with a colon get another sign for it, because Yarn ends the name there",
      ),
      speaker,
    );
  if (!speaker && text.some((x) => x.includes(":")))
    losses.add(
      message(
        "Narration with a colon. Yarn takes the words before it for a speaker",
      ),
      lineLabel(line, losses.say),
    );
  if (/\\[[\]\\]/.test(speaker + text.join("\n")))
    losses.add(
      message(
        "Check the backslashes after import. Versions of Yarn read them differently",
      ),
      lineLabel(line, losses.say),
    );
  if (notes.length)
    losses.add(
      message(
        "Kept as comments that the game can’t read: emotions, directions, cues and animations",
      ),
      lineLabel(line, losses.say),
    );
  text.forEach((x, i) =>
    body.push(
      (said ? guarded(said) + ": " + escape(x) : guarded(x)) +
        " " +
        tag(line.id, i),
    ),
  );
  const [first] = options;
  if (first?.auto) {
    const go = [
      ...first.notes.map(note),
      ...first.steps.flatMap(step),
      ...(first.target ? [`<<jump ${first.target}>>`] : []),
    ];
    body.push(
      ...(first.when === true || !go.length
        ? go
        : [`<<if ${print(first.when, style)}>>`, ...indent(go), "<<endif>>"]),
    );
  } else
    for (const o of options)
      body.push(
        "-> " +
          escape(o.text) +
          (o.when === true ? "" : ` <<if ${print(o.when, style)}>>`) +
          " " +
          tag(o.id),
        ...indent([
          ...o.notes.map(note),
          ...o.steps.flatMap(step),
          ...(o.target ? [`<<jump ${o.target}>>`] : []),
        ]),
      );
  const at = line.position;
  return node(
    name,
    at ? [`position: ${Math.round(at.x)},${Math.round(at.y)}`] : [],
    body,
  );
}
/** One file for Yarn Spinner 3. */
export function writeYarn(plan: Plan) {
  roundedNumbers(plan, 16_777_216);
  for (const p of plan.parts)
    if (p.text.length > 1)
      plan.losses.add(
        message(
          "Shown one paragraph at a time, because a line of Yarn has no line breaks",
        ),
        lineLabel(p.line, plan.losses.say),
      );
  return [
    // Comments stand inside a node, where every version allows them.
    ...node(
      "story_variables",
      [],
      [
        note(plan.title.replace(/\s+/g, " ").trim() || "Dialogue"),
        note(
          "Made with Script Orchard. Your changes here don’t go back there.",
        ),
        ...plan.starts.map((s) => note(`Start: ${s.name} (${s.label})`)),
        ...plan.events.map((e) => note(`World event: ${e.name} (${e.label})`)),
        ...plan.schedule.map((s) => note("Schedule: " + s)),
        ...plan.variables.flatMap((v) => [
          ...(v.title ? [note(v.title)] : []),
          `<<declare $${v.name} = ${digits(v.initial)}>>`,
        ]),
        ...(plan.quests.length
          ? [note("Quests: 0 is open, 1 is done, 2 is failed.")]
          : []),
        ...plan.quests.flatMap((q) => [
          ...q.notes.map(note),
          `<<declare $${q.name} = ${q.initial}>>`,
        ]),
      ],
    ),
    ...plan.events.flatMap((e) =>
      node(
        e.name,
        [],
        e.ways.flatMap(({ when, to }) =>
          when === true
            ? [`<<jump ${to}>>`]
            : [
                `<<if ${print(when, style)}>>`,
                `    <<jump ${to}>>`,
                "<<endif>>",
              ],
        ),
      ),
    ),
    ...plan.parts.flatMap((p) => part(p, plan)),
    "",
  ].join("\n");
}

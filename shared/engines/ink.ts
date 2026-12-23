import { message } from "../message.ts";
import type { Plan, Part, Step } from "./plan.ts";
import {
  digits,
  lineLabel,
  print,
  roundedNumbers,
  type Style,
} from "./plan.ts";

const largest = 2_147_483_647;
const style: Style = {
  variable: (name) => name,
  room: () => 0.0001,
  // A whole number beyond 32 bits is written with a decimal point.
  number: (n) =>
    digits(n) + (Math.abs(n) > largest && Number.isInteger(n) ? ".0" : ""),
};
/**
 * Text as Ink shows it. A backslash takes the meaning away from the next
 * sign. Ink removes comments before it reads anything else, so both signs of
 * a comment need one.
 */
const escape = (text: string) =>
  text
    .replace(/\/(?=[/*])|(?<=\/)[/*]|->|[\\{}|#[\]<>]/g, "\\$&")
    .replace(
      /^(?=[*+\-=~&!]|(?:TODO|INCLUDE|VAR|CONST|LIST|EXTERNAL|else)\b)/,
      "\\",
    );
const note = (text: string) => "// " + text;

function step(s: Step): string[] {
  if ("fail" in s)
    return ["{ " + print(s.fail, style) + ":", `    ~ ${s.name} = 2`, "}"];
  if (s.op === "set") return [`~ ${s.name} = ${style.number(s.value)}`];
  const sign = s.value < 0 ? "-" : "+";
  return [`~ ${s.name} = ${s.name} ${sign} ${style.number(Math.abs(s.value))}`];
}
function part({ name, line, text, needs, options, notes }: Part) {
  const out = ["", `=== ${name} ===`];
  if (needs !== true)
    out.push("{ " + print({ not: needs }, style) + ":", "    -> DONE", "}");
  const speaker = line.speaker.replace(/\s+/g, " ").trim();
  const tags = ["id:" + line.id, ...notes].map(
    (tag) => " # " + escape(tag.replace(/\s+/g, " ").trim()),
  );
  text.forEach((x, i) =>
    out.push(
      escape((speaker && !i ? speaker + ": " : "") + x) +
        (i ? "" : tags.join("")),
    ),
  );
  const [first] = options;
  if (first?.auto) {
    const steps = [...first.notes.map(note), ...first.steps.flatMap(step)];
    const go = "-> " + (first.target || "DONE");
    if (first.when === true) return [...out, ...steps, go];
    return [
      ...out,
      "{ " + print(first.when, style) + ":",
      ...[...steps, go].map((x) => "    " + x),
      "}",
      "-> DONE",
    ];
  }
  for (const o of options) {
    const rule = o.when === true ? "" : `{ ${print(o.when, style)} } `;
    out.push(
      `+ ${rule}[${escape(o.text)} # ${escape("id:" + o.id.replace(/\s+/g, " "))}]`,
      ...[
        ...o.notes.map(note),
        ...o.steps.flatMap(step),
        "-> " + (o.target || "DONE"),
      ].map((x) => "    " + x),
    );
  }
  // Nothing can be chosen: the conversation ends instead of an error.
  if (!options.length) out.push("-> DONE");
  else if (options.every((o) => o.when !== true)) out.push("+ -> DONE");
  return out;
}
/** A story for Ink 1.1 or newer. */
export function writeInk(plan: Plan) {
  roundedNumbers(plan, largest);
  const { losses } = plan;
  for (const p of plan.parts)
    if (p.text.length > 1)
      losses.add(
        message(
          "Shown one paragraph at a time, because a line of Ink has no line breaks",
        ),
        lineLabel(p.line, losses.say),
      );
  const start = plan.starts[0]?.name;
  return [
    note(plan.title.replace(/\s+/g, " ").trim() || "Dialogue"),
    note("Made with Script Orchard. Your changes here don’t go back there."),
    note('Start a conversation with story.ChoosePathString("name").'),
    ...plan.starts.map((s) => note(`Start: ${s.name} (${s.label})`)),
    ...plan.events.map((e) => note(`World event: ${e.name} (${e.label})`)),
    ...plan.schedule.map((s) => note("Schedule: " + s)),
    "",
    ...plan.variables.flatMap((v) => [
      ...(v.title ? [note(v.title)] : []),
      `VAR ${v.name} = ${style.number(v.initial)}`,
    ]),
    ...(plan.quests.length
      ? ["", note("Quests: 0 is open, 1 is done, 2 is failed.")]
      : []),
    ...plan.quests.flatMap((q) => [
      ...q.notes.map(note),
      `VAR ${q.name} = ${q.initial}`,
    ]),
    "",
    start ? "-> " + start : "-> DONE",
    ...plan.events.flatMap((e) => [
      "",
      `=== ${e.name} ===`,
      ...e.ways.flatMap(({ when, to }) =>
        when === true
          ? ["-> " + to]
          : ["{ " + print(when, style) + ":", "    -> " + to, "}"],
      ),
      ...(e.ways.some((w) => w.when === true) ? [] : ["-> DONE"]),
    ]),
    ...plan.parts.flatMap(part),
    "",
  ].join("\n");
}

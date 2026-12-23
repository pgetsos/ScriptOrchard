// What the files for Unity and Unreal have in common: the game as plain lists,
// without parts that only the app needs.
import { isAuto } from "../game.ts";
import { message, type Say } from "../message.ts";
import type { Condition, Game, Line } from "../model.ts";
import { speakerNames } from "../speakers.ts";
import { plain } from "../translation/units.ts";
import { audioKind, lineName, wavFormat } from "../voice.ts";
import { lineLabel, Losses } from "./plan.ts";

export type Words = { locale: string; text: string };
export type Recording = {
  locale: string;
  /** A path in the download, or a reference while nothing was read yet. */
  file: string;
  seconds: number;
  outdated: boolean;
};
/** A list of rules: all must hold. Each holds when one comparison does. */
export const rulesOf = (list: Condition[] = []) =>
  list.map((c) => ({
    any: ("any" in c ? c.any : [c]).map(({ variable, op, value }) => ({
      variable,
      op,
      value,
    })),
  }));

function recordingsOf(l: Line): Recording[] {
  const files: [string, string | undefined][] = [
    ["", l.audio],
    ...Object.entries(l.takes ?? {}).flatMap(([code, take]) =>
      code ? [[code, take.audio] as [string, string | undefined]] : [],
    ),
  ];
  return files.flatMap(([locale, file]) => {
    if (!file) return [];
    const take = l.takes?.[locale];
    const wording = locale ? l.translations[locale] : l.text;
    return [
      {
        locale,
        file,
        seconds: take?.seconds ?? 0,
        outdated: take?.script !== wording || take?.speaker !== l.speaker,
      },
    ];
  });
}

/** Every text is one that JSON readers of both engines accept. */
export function dataOf(g: Game, say?: Say) {
  const losses = new Losses(say);
  const clean = (text: string | undefined, label: () => string) => {
    const now = plain(text ?? "");
    if (text && now !== text.replace(/\r\n?/g, "\n"))
      losses.add(
        message("Hidden signs that games can’t read are removed from"),
        label(),
      );
    return now;
  };
  const words = (list: Record<string, string>, label: () => string): Words[] =>
    Object.entries(list).flatMap(([locale, text]) =>
      text.trim() ? [{ locale: plain(locale), text: clean(text, label) }] : [],
    );
  // An ID with a hidden sign would become another one.
  const same = (id: string) => (plain(id) === id ? id : lineName(id));
  const refer = <T extends { variable: string }>(x: T) => ({
    ...x,
    variable: same(x.variable),
  });
  const rules = (list?: Condition[]) =>
    rulesOf(list).map(({ any }) => ({ any: any.map(refer) }));
  const effects = (
    list: { variable: string; op: "set" | "add"; value: number }[],
  ) => list.map(({ variable, op, value }) => refer({ variable, op, value }));

  const lines = g.lines.map((l) => {
    const label = () => lineLabel(l, losses.say);
    const fact = (text?: string) => clean(text, label);
    return {
      id: same(l.id),
      start: fact(l.entry).trim(),
      trigger: fact(l.trigger).trim(),
      speaker: fact(l.speaker),
      text: fact(l.text),
      character: fact(l.character),
      scene: fact(l.scene),
      kind: fact(l.kind),
      emotion: fact(l.emotion),
      direction: fact(l.direction),
      animation: fact(l.animation),
      cue: fact(l.cue),
      sequence: (l.sequence ?? []).map((x) => ({
        at: x.at,
        kind: fact(x.kind),
        value: fact(x.value),
      })),
      requirements: rules(l.requirements),
      choices: l.choices.map((c) => ({
        id: same(c.id),
        text: fact(c.text),
        target: same(c.target),
        auto: isAuto(c, l),
        consequence: fact(c.consequence),
        quest: same(c.quest),
        conditions: rules(c.conditions),
        effects: effects(c.effects),
        translations: words(c.translations, label),
      })),
      translations: words(l.translations, label),
      voices: recordingsOf(l).map((v) => ({ ...v, locale: plain(v.locale) })),
    };
  });
  for (const x of g.scenarios ?? [])
    losses.add(
      message("Not in the files: saved tests"),
      plain(x.title).trim() || x.id,
    );
  return {
    losses,
    lines,
    variables: g.variables.map((v) => ({
      id: same(v.id),
      key: v.key ?? "",
      title: clean(v.title, () => v.title),
      kind: plain(v.kind),
      character: same(v.character),
      initial: v.initial,
    })),
    quests: g.quests.map((q) => {
      const fact = (text: string) => clean(text, () => q.title);
      return {
        id: same(q.id),
        key: q.key ?? "",
        title: fact(q.title),
        objectives: fact(q.objectives),
        requirements: fact(q.requirements),
        rewards: fact(q.rewards),
        dependencies: q.dependencies.map(same),
        steps: (q.steps ?? []).map((s) => ({
          id: same(s.id),
          title: fact(s.title),
          optional: s.optional,
          conditions: rules(s.conditions),
        })),
        conditions: rules(q.conditions),
        failure: rules(q.failure),
        effects: effects(q.effects),
      };
    }),
    schedule: (g.schedule ?? []).map((x) => ({
      id: same(x.id),
      npc: plain(x.npc),
      place: plain(x.place),
      from: x.from,
      until: x.until,
      line: same(x.line),
    })),
    speakers: speakerNames(g).flatMap((s) => {
      const translations = words(s.translations, () => s.text);
      return translations.length ? [{ text: plain(s.text), translations }] : [];
    }),
  };
}
export type Data = ReturnType<typeof dataOf>;

/** Whether Unreal imports a recording in every version: WAV with 16 bits. */
export function plainSound(bytes: Uint8Array) {
  if (audioKind(bytes) !== "wav") return false;
  const format = wavFormat(bytes);
  return (
    format?.bits === 16 && (format.channels === 1 || format.channels === 2)
  );
}

// Data tables for Unreal, as JSON. src/unreal/ScriptOrchardTables.h has a
// struct for each table, with a property for each field here.
import { message, type Say } from "../message.ts";
import type { Game } from "../model.ts";
import { hash, lineName, localeName } from "../voice.ts";
import { dataOf, type Recording, type Words } from "./data.ts";

/** Where the README tells people to put the recordings. */
const voiceFolder = "/Game/ScriptOrchard/Voice/";
/** The name of a recording in Unreal, which allows no dots. */
export const soundName = (path: string) =>
  "VO_" +
  path
    .replace(/^.*\//, "")
    .replace(/\.[^.]*$/, "")
    .replace(/\./g, "_");
function voiceOf(voices: Recording[], locale: string) {
  const voice = voices.find((v) => v.locale === locale);
  const name = voice && soundName(voice.file);
  return {
    Voice: name ? voiceFolder + name + "." + name : "",
    VoiceSeconds: voice?.seconds ?? 0,
    VoiceOutdated: voice?.outdated ?? false,
  };
}

/**
 * Row names: Latin letters, digits, _ and -, which are different without
 * regard to case. IDs and keys that are such names already stay as they are.
 */
function naming() {
  const used = new Set<string>();
  return (id: string) => {
    let base = lineName(id);
    // Unreal writes "None" for no name at all.
    if (base.toLowerCase() === "none") base += "-" + hash(id);
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = base + "-" + n;
    used.add(name.toLowerCase());
    return name;
  };
}

export function unrealTables(g: Game, say?: Say) {
  const { losses, ...data } = dataOf(g, say);
  const names = (list: { id: string; key?: string; title?: string }[]) => {
    const name = naming();
    return new Map(
      list.map((x) => {
        const was = x.key || x.id,
          now = name(was);
        if (was !== now)
          losses.add(
            message("Written differently, because names in Unreal are simple"),
            losses.say(
              message("{name} is {now}", { name: x.title?.trim() || was, now }),
            ),
          );
        return [x.id, now];
      }),
    );
  };
  const variables = names(data.variables),
    quests = names(data.quests),
    // Translations of both are rows of one table.
    texts = names(
      data.lines.flatMap((l) => [l, ...l.choices].map(({ id }) => ({ id }))),
    );
  /** A link to something that is gone stays a link that leads nowhere. */
  const to = (map: Map<string, string>, id: string) =>
    !id ? "" : (map.get(id) ?? "missing-" + hash(id));

  type Rules = (typeof data.lines)[number]["requirements"];
  type Effects = (typeof data.quests)[number]["effects"];
  const rules = (list: Rules) =>
    list.map(({ any }) => ({
      Any: any.map((c) => ({
        Variable: to(variables, c.variable),
        Op: c.op,
        Value: c.value,
      })),
    }));
  const effects = (list: Effects) =>
    list.map((e) => ({
      Variable: to(variables, e.variable),
      Op: e.op,
      Value: e.value,
    }));

  const speakers = new Map(data.speakers.map((s) => [s.text, s.translations]));
  const wording = (list: Words[] | undefined, locale: string) =>
    list?.find((t) => t.locale === locale)?.text;
  const translations = data.lines.flatMap((l) => {
    const names = speakers.get(l.speaker);
    const locales = new Set(
      [...l.translations, ...(names ?? [])].map((x) => x.locale),
    );
    const row = (locale: string, id: string) => ({
      Name: localeName(locale) + "." + to(texts, id),
      Locale: locale,
      Of: to(texts, id),
    });
    return [
      ...[...locales].map((locale) => {
        const text = wording(l.translations, locale);
        return {
          ...row(locale, l.id),
          Speaker: wording(names, locale) ?? l.speaker,
          Text: text ?? l.text,
          // The words and the voice are always in one language.
          ...voiceOf(l.voices, text === undefined ? "" : locale),
        };
      }),
      ...l.choices.flatMap((c) =>
        c.translations.map((t) => ({
          ...row(t.locale, c.id),
          Speaker: "",
          Text: t.text,
          ...voiceOf([], ""),
        })),
      ),
    ];
  });
  const tables = {
    Lines: data.lines.map((l) => ({
      Name: to(texts, l.id),
      Start: l.start,
      Trigger: l.trigger,
      Speaker: l.speaker,
      Text: l.text,
      ...voiceOf(l.voices, ""),
      Requirements: rules(l.requirements),
      Choices: l.choices.map((c) => ({
        Id: to(texts, c.id),
        Text: c.text,
        Target: to(texts, c.target),
        Auto: c.auto,
        Consequence: c.consequence,
        Quest: to(quests, c.quest),
        Conditions: rules(c.conditions),
        Effects: effects(c.effects),
      })),
      Kind: l.kind,
      Character: l.character,
      Scene: l.scene,
      Emotion: l.emotion,
      Direction: l.direction,
      Animation: l.animation,
      Cue: l.cue,
      Sequence: l.sequence.map((x) => ({
        At: x.at,
        Kind: x.kind,
        Value: x.value,
      })),
    })),
    Translations: translations,
    Variables: data.variables.map((v) => ({
      Name: to(variables, v.id),
      Title: v.title,
      Kind: v.kind,
      Character: v.character,
      Initial: v.initial,
    })),
    Quests: data.quests.map((q) => ({
      Name: to(quests, q.id),
      Title: q.title,
      Objectives: q.objectives,
      Requirements: q.requirements,
      Rewards: q.rewards,
      Dependencies: q.dependencies.map((id) => to(quests, id)),
      Steps: q.steps.map((s) => ({
        Title: s.title,
        Optional: s.optional,
        Conditions: rules(s.conditions),
      })),
      Conditions: rules(q.conditions),
      Failure: rules(q.failure),
      Effects: effects(q.effects),
    })),
    Schedule: data.schedule.map((x, i) => ({
      Name: "slot_" + (i + 1),
      Npc: x.npc,
      Place: x.place,
      From: x.from,
      Until: x.until,
      Line: to(texts, x.line),
    })),
  };
  return { tables, losses: losses.list() };
}

/** One file for each table. Unreal refuses a table without rows. */
export function writeUnreal(g: Game, say?: Say) {
  const { tables, losses } = unrealTables(g, say);
  const files: Record<string, string> = {};
  for (const [name, rows] of Object.entries(tables))
    if (rows.length)
      files["DT_ScriptOrchard" + name + ".json"] =
        JSON.stringify(rows, null, 2) + "\n";
  return { files, losses };
}

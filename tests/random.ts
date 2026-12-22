import { choice, line } from "../shared/game.ts";
import {
  blank,
  newAct,
  newChapter,
  newScene,
  outline,
  type Project,
} from "../shared/model.ts";

/** Repeatable random numbers, so a failing case can be run again. */
export function random(seed: number) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const below = (n: number) => Math.floor(next() * n);
  return {
    next,
    below,
    chance: (p: number) => next() < p,
    pick: <T>(list: readonly T[]) => list[below(list.length)],
  };
}
export type Random = ReturnType<typeof random>;

let count = 0;
/** A word that appears nowhere else, to follow what became of an edit. */
export const marker = () => "w" + (++count).toString(36) + "q";
const words = "tide harbour lantern winter road letter bell quiet".split(" ");
export const sentence = (r: Random) =>
  Array.from({ length: 3 + r.below(6) }, () => r.pick(words)).join(" ") + ".";
/** A small novel with a game. `scale` makes its scenes that many times longer. */
export function sampleBook(r: Random, scale = 1): Project {
  const p = blank();
  p.acts = Array.from({ length: 2 }, () => ({
    ...newAct(),
    title: sentence(r),
    chapters: Array.from({ length: 2 }, () => ({
      ...newChapter(),
      scenes: Array.from({ length: 3 }, () => ({
        ...newScene(),
        title: sentence(r),
        html: true,
        body: Array.from(
          { length: (1 + r.below(4)) * scale },
          () => "<p>" + sentence(r) + " " + sentence(r) + "</p>",
        ).join(""),
      })),
    })),
  }));
  p.entries = Array.from({ length: 5 }, (_, i) => ({
    id: crypto.randomUUID(),
    title: "Entry " + i,
    category: "Characters",
    tags: ["one"],
    aliases: [],
    body: sentence(r),
    always: false,
    manual: false,
  }));
  p.game = {
    variables: [],
    quests: [],
    lines: Array.from({ length: 6 }, () => ({
      ...line(outline(p)[0].scene.id),
      text: sentence(r),
      choices: [{ ...choice(), text: sentence(r) }],
    })),
  };
  return p;
}
/** Changes a project in one of the ways the app does. */
export function randomEdit(p: Project, r: Random) {
  const rows = outline(p);
  const { scene, chapter } = r.pick(rows);
  const swap = (list: unknown[]) => {
    const [item] = list.splice(r.below(list.length), 1);
    list.splice(r.below(list.length + 1), 0, item);
  };
  const edits: (() => void)[] = [
    () => (scene.body += "<p>" + marker() + "</p>"),
    () => (scene.title = marker()),
    () => (scene.summary = marker()),
    () => chapter.scenes.push({ ...newScene(), title: marker() }),
    () => {
      if (chapter.scenes.length > 1)
        chapter.scenes.splice(r.below(chapter.scenes.length), 1);
    },
    () => swap(chapter.scenes),
    () => swap(p.acts),
    () => {
      // Move a scene to another chapter.
      const to = r.pick(rows).chapter;
      if (to === chapter || chapter.scenes.length < 2) return;
      to.scenes.push(chapter.scenes.pop()!);
    },
    () => p.acts.push(newAct()),
    () => {
      if (p.entries.length) r.pick(p.entries).body = marker();
    },
    () => {
      if (p.entries.length) r.pick(p.entries).aliases.push(marker());
    },
    () => {
      if (p.entries.length > 1) p.entries.splice(r.below(p.entries.length), 1);
    },
    () =>
      p.entries.push({
        id: crypto.randomUUID(),
        title: marker(),
        category: "Lore",
        tags: [],
        aliases: [],
        body: "",
        always: false,
        manual: false,
      }),
    () => {
      p.game ??= { variables: [], quests: [], lines: [] };
      p.game.lines.push(line(scene.id));
    },
    () => {
      if (p.game?.lines.length) r.pick(p.game.lines).text = marker();
    },
    () => {
      if (p.goal === undefined) p.goal = r.below(900);
      else delete p.goal;
    },
    () => (p.title = marker()),
  ];
  r.pick(edits)();
}

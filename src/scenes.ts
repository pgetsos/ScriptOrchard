import {
  outline,
  type Entry,
  type Line,
  type Project,
  type Scene,
} from "../shared/model.ts";
import { readingTime } from "./author.ts";
import { wordCount } from "../shared/text.ts";

export const threadNames = (value?: string) =>
  (value || "")
    .split(/[,\n]/g)
    .map((s) => s.trim())
    .filter(Boolean);

export function speakerMatches(line: Line, entry: Entry) {
  if (line.character) return line.character === entry.id;
  const name = line.speaker.trim().toLowerCase();
  return (
    !!name &&
    [entry.title, ...entry.aliases].some((n) => n.trim().toLowerCase() === name)
  );
}

export function linesByScene(p: Project) {
  const index = new Map<string, Line[]>();
  for (const l of p.game?.lines || []) {
    const list = index.get(l.scene) || [];
    list.push(l);
    index.set(l.scene, list);
  }
  return index;
}

export function scenePlace(p: Project, scene: Scene) {
  const place = scene.location;
  return (
    p.entries.find((e) => e.id === place) ??
    (place ? p.entries.find((e) => e.title === place) : undefined)
  );
}

export function measures(scene: Scene, lines: Line[]) {
  return {
    words: wordCount(scene),
    seconds: lines.reduce((t, l) => t + readingTime(l), 0),
    branches: lines.filter((l) => l.choices.length > 1).length,
  };
}

// A dependency points from the scene to an earlier prerequisite. Walking
// downstream from this scene finds every target that would close a cycle.
export function blockedDependencies(scenes: Scene[], key: string) {
  const children = new Map<string, string[]>();
  for (const s of scenes) {
    for (const parent of s.dependsOn || []) {
      const list = children.get(parent) ?? [];
      list.push(s.id);
      children.set(parent, list);
    }
  }
  const blocked = new Set([key]);
  for (const id of blocked) {
    for (const child of children.get(id) || []) blocked.add(child);
  }
  return blocked;
}

export function addDependency(p: Project, key: string, parent: string) {
  const scenes = outline(p).map((r) => r.scene);
  const scene = scenes.find((s) => s.id === key);
  if (
    !scene ||
    !scenes.some((s) => s.id === parent) ||
    scene.dependsOn?.includes(parent) ||
    blockedDependencies(scenes, key).has(parent)
  )
    return false;
  (scene.dependsOn ??= []).push(parent);
  return true;
}

export function moveBeat(text: string, from: number, to: number) {
  const sep = text.includes("\r\n") ? "\r\n" : "\n";
  const beats = text.split(/\r?\n/);
  if (
    ![from, to].every(
      (n) => Number.isInteger(n) && n >= 0 && n < beats.length,
    ) ||
    from === to
  )
    return text;
  const [beat] = beats.splice(from, 1);
  beats.splice(to, 0, beat);
  return beats.join(sep);
}

/** Where a promise to the reader stands, in English, and the tone of a badge. */
// i18n: 0
export function payoffStatus(
  promise: NonNullable<Project["promises"]>[number],
  pos: (key: string) => number,
  current: number,
) {
  const start = pos(promise.setup),
    end = pos(promise.payoff);
  const due = promise.due ? pos(promise.due) : -1;
  if (start < 0) return ["Missing setup", "warn"];
  if (promise.due && due < 0) return ["Missing deadline", "warn"];
  if (promise.due && due <= start) return ["Deadline must follow setup", "bad"];
  if (end < 0) {
    if (due >= 0 && current > due) return ["Overdue", "bad"];
    return [current === due && due >= 0 ? "Due here" : "Unresolved", "warn"];
  }
  if (end <= start) return ["Payoff comes before setup", "bad"];
  if (due >= 0 && end > due) return ["Paid off late", "warn"];
  return ["Paid off", "ok"];
}

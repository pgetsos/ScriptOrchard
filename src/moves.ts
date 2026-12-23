import {
  newChapter,
  newScene,
  outline,
  type Act,
  type Chapter,
  type Project,
  type Scene,
} from "../shared/model.ts";
import { t } from "./i18n.ts";

// Moving things around in the outline. Each function changes the project it is
// given and answers whether anything moved, so that nothing is announced or
// offered for Undo when a card is dropped where it already was.

type Found =
  | { kind: "Act"; item: Act; siblings: Act[] }
  | { kind: "Chapter"; item: Chapter; siblings: Chapter[]; act: Act }
  | { kind: "Scene"; item: Scene; siblings: Scene[]; chapter: Chapter };

function find(p: Project, key: string): Found | undefined {
  for (const act of p.acts) {
    if (act.id === key) return { kind: "Act", item: act, siblings: p.acts };
    for (const chapter of act.chapters) {
      if (chapter.id === key)
        return { kind: "Chapter", item: chapter, siblings: act.chapters, act };
      for (const scene of chapter.scenes)
        if (scene.id === key)
          return {
            kind: "Scene",
            item: scene,
            siblings: chapter.scenes,
            chapter,
          };
    }
  }
}

/** Takes an item out of one list and puts it in another, or elsewhere in it. */
function shift<T>(from: T[], item: T, to: T[], at: number) {
  from.splice(from.indexOf(item), 1);
  to.splice(at, 0, item);
}

/** Puts a scene in a chapter, before another scene or at the end. */
export function placeScene(
  p: Project,
  key: string,
  chapter: string,
  before = "",
) {
  const scene = find(p, key),
    dest = find(p, chapter);
  if (scene?.kind !== "Scene" || dest?.kind !== "Chapter" || key === before)
    return false;
  const { item, siblings } = scene,
    list = dest.item.scenes;
  const i = list.indexOf(item),
    next = before ? list.findIndex((x) => x.id === before) : -1;
  if (i >= 0 && i + 1 === (next < 0 ? list.length : next)) return false;
  const at = next < 0 ? list.length : next;
  shift(siblings, item, list, i >= 0 && i < at ? at - 1 : at);
  // A chapter always has a scene to write in.
  if (!siblings.length) siblings.push(newScene());
  return true;
}

/**
 * Drops an act, chapter or scene on another item of the outline: next to one
 * of its own kind, or at the end of the chapter or act it belongs in.
 */
export function moveItem(p: Project, from: string, to: string) {
  const item = find(p, from),
    target = find(p, to);
  if (!item || !target || from === to) return false;
  if (item.kind === "Scene") {
    if (target.kind === "Chapter")
      return (
        item.chapter !== target.item && placeScene(p, from, target.item.id)
      );
    if (target.kind === "Act") {
      const last = target.item.chapters.at(-1)!;
      return !target.item.chapters.includes(item.chapter)
        ? placeScene(p, from, last.id)
        : false;
    }
    if (item.chapter !== target.chapter)
      return placeScene(p, from, target.chapter.id, to);
  }
  if (item.kind === "Chapter" && target.kind !== "Scene") {
    const act = target.kind === "Act" ? target.item : target.act;
    if (act === item.act && target.kind === "Act") return false;
    if (act !== item.act) {
      shift(
        item.siblings,
        item.item,
        act.chapters,
        target.kind === "Act"
          ? act.chapters.length
          : act.chapters.indexOf(target.item),
      );
      if (!item.siblings.length) item.siblings.push(newChapter());
      return true;
    }
  }
  if (item.kind !== target.kind) return false;
  // Within one list, the item takes the place of the other.
  const list = item.siblings as { id: string }[];
  shift(list, item.item, list, list.indexOf(target.item));
  return true;
}

/** Whether something can be dropped on an item, without moving it. */
export function canMove(p: Project, from: string, to: string) {
  const item = find(p, from),
    target = find(p, to);
  if (!item || !target || from === to) return false;
  if (item.kind === target.kind) return true;
  if (item.kind === "Scene")
    return target.kind === "Chapter"
      ? target.item !== item.chapter
      : target.kind === "Act" && !target.item.chapters.includes(item.chapter);
  return (
    item.kind === "Chapter" && target.kind === "Act" && target.item !== item.act
  );
}

/** Each kind has its own sentence, as its gender matters in many languages. */
const named = ({ kind, item }: Found) =>
  item.title.trim()
    ? t("“{title}”", { title: item.title.trim() })
    : kind === "Act"
      ? t("the untitled act")
      : kind === "Chapter"
        ? t("the untitled chapter")
        : t("the untitled scene");
/** "Moved “Dusk” to Chapter 2", for the message with Undo. */
export function moveNotice(p: Project, from: string, to: string) {
  const item = find(p, from),
    target = find(p, to);
  if (!item || !target) return t("Moved");
  const name = named(item);
  if (item.kind === "Scene") {
    const chapter =
      target.kind === "Scene"
        ? target.chapter
        : target.kind === "Chapter"
          ? target.item
          : target.item.chapters.at(-1);
    if (chapter && chapter !== item.chapter)
      return t("Moved {name} to Chapter {n}", {
        name,
        n: outline(p).find((r) => r.chapter === chapter)!.n,
      });
  }
  if (item.kind === "Chapter" && target.kind !== "Scene") {
    const act = target.kind === "Act" ? target.item : target.act;
    if (act !== item.act)
      return t("Moved {name} to Act {n}", { name, n: p.acts.indexOf(act) + 1 });
  }
  return t("Moved {name}", { name });
}

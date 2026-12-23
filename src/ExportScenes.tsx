import { ChevronDown, ChevronRight } from "lucide-react";
import {
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { chosenIn, partsOf } from "../shared/exports";
import type { Project } from "../shared/model";
import { composing } from "./keys";
import { t } from "./i18n";
import { actName, chapterName, sceneName } from "./partNames";

type Row = {
  id: string;
  name: string;
  level: number;
  /** The scenes in it, and chapters without scenes. */
  leaves: string[];
  /** Absent when nothing can be shown below it. */
  open?: boolean;
  parent?: string;
};
/** What stands in the list. A search opens every chapter that has a match. */
function rowsOf(acts: Project["acts"], open: Set<string>, search: string) {
  const words = search.trim().toLowerCase();
  const found = (name: string) => name.toLowerCase().includes(words);
  const rows: Row[] = [];
  let n = 0;
  for (const [i, act] of acts.entries()) {
    const chapters: Row[] = [],
      inside: string[] = [];
    const title = actName(act, i),
      whole = found(title);
    for (const chapter of act.chapters) {
      const name = chapterName(chapter, ++n),
        ids = chapter.scenes.map(({ id }) => id),
        leaves = ids.length ? ids : [chapter.id];
      inside.push(...leaves);
      const all = whole || found(name);
      const scenes = chapter.scenes
        .map((scene, j) => ({
          id: scene.id,
          name: sceneName(scene, j),
          level: 3,
          leaves: [scene.id],
          parent: chapter.id,
        }))
        .filter((scene) => all || found(scene.name));
      if (!all && !scenes.length) continue;
      const shown = open.has(chapter.id) || (words !== "" && !all);
      chapters.push({
        id: chapter.id,
        name: chapter.title.trim() ? `${n}. ${name}` : name,
        level: 2,
        leaves,
        parent: act.id,
        ...(scenes.length ? { open: shown } : {}),
      });
      if (shown) for (const scene of scenes) chapters.push(scene);
    }
    if (!chapters.length && !(whole && words)) continue;
    rows.push({ id: act.id, name: title, level: 1, leaves: inside });
    for (const row of chapters) rows.push(row);
  }
  return rows;
}

/**
 * The outline with a box for each act, chapter and scene. It is one stop for
 * the Tab key, as a long book has thousands of rows. `parts` is undefined for
 * the whole book.
 */
export function ExportScenes({
  acts,
  parts,
  change,
}: {
  acts: Project["acts"];
  parts?: string[];
  change: (parts?: string[]) => void;
}) {
  const [open, setOpen] = useState(() => new Set<string>()),
    [search, find] = useState(""),
    [at, go] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const chosen = useMemo(
    () => chosenIn(acts, parts ?? acts.map(({ id }) => id)),
    [acts, parts],
  );
  const rows = useMemo(() => rowsOf(acts, open, search), [acts, open, search]);
  const current = rows.some(({ id }) => id === at) ? at : rows[0]?.id;
  function toggle({ leaves }: Row) {
    const next = new Set(chosen),
      full = leaves.every((id) => chosen.has(id));
    for (const id of leaves)
      if (full) next.delete(id);
      else next.add(id);
    change(partsOf(acts, next));
  }
  function fold(id: string, shown: boolean) {
    const next = new Set(open);
    if (shown) next.add(id);
    else next.delete(id);
    setOpen(next);
  }
  const focus = (id?: string) => {
    if (!id) return;
    go(id);
    list.current
      ?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`)
      ?.focus();
  };
  function key(e: ReactKeyboardEvent) {
    const i = rows.findIndex(({ id }) => id === current),
      row = rows[i];
    if (!row || composing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "ArrowDown") focus(rows[i + 1]?.id);
    else if (e.key === "ArrowUp") focus(rows[i - 1]?.id);
    else if (e.key === "PageDown")
      focus(rows[Math.min(rows.length - 1, i + 10)].id);
    else if (e.key === "PageUp") focus(rows[Math.max(0, i - 10)].id);
    else if (e.key === "Home") focus(rows[0].id);
    else if (e.key === "End") focus(rows.at(-1)!.id);
    else if (e.key === "ArrowRight") {
      if (row.open === false) fold(row.id, true);
      else if (rows[i + 1]?.level > row.level) focus(rows[i + 1].id);
    } else if (e.key === "ArrowLeft") {
      if (row.open && open.has(row.id)) fold(row.id, false);
      else focus(row.parent);
    } else if (e.key === " " || e.key === "Enter") toggle(row);
    else return;
    e.preventDefault();
  }
  return (
    <div className="export-scenes">
      <input
        type="search"
        aria-label={t("Find a chapter or scene")}
        placeholder={t("Find a chapter or scene")}
        value={search}
        onChange={(e) => find(e.target.value)}
      />
      <div className="export-others">
        <button type="button" onClick={() => change(undefined)}>
          {t("Choose all")}
        </button>
        <button type="button" onClick={() => change([])}>
          {t("Choose none")}
        </button>
      </div>
      {rows.length ? (
        <div
          ref={list}
          role="tree"
          aria-label={t("Chapters and scenes")}
          aria-multiselectable="true"
          className="export-tree"
          tabIndex={-1}
        >
          {rows.map((row) => {
            const { id, name, level, leaves } = row;
            const count = leaves.filter((x) => chosen.has(x)).length;
            const state =
              count === 0
                ? "false"
                : count === leaves.length
                  ? "true"
                  : "mixed";
            return (
              <div
                key={id}
                data-row={id}
                role="treeitem"
                aria-level={level}
                aria-checked={state}
                aria-expanded={row.open}
                tabIndex={id === current ? 0 : -1}
                onKeyDown={key}
                onClick={() => {
                  focus(id);
                  toggle(row);
                }}
              >
                <span
                  className="export-fold"
                  aria-hidden="true"
                  onClick={(e) => {
                    if (row.open === undefined) return;
                    e.stopPropagation();
                    focus(id);
                    fold(id, !row.open);
                  }}
                >
                  {row.open === undefined ? null : row.open ? (
                    <ChevronDown />
                  ) : (
                    <ChevronRight />
                  )}
                </span>
                <span className="export-box" aria-hidden="true" />
                <span className="export-name">{name}</span>
                {level < 3 && leaves.length > 1 && (
                  <small>
                    {t("{n} of {total}", { n: count, total: leaves.length })}
                  </small>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <p>{t("Nothing has this name.")}</p>
      )}
    </div>
  );
}

import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { locator, type Block } from "../shared/anchor";
import type { Note } from "../shared/comments";
import type { Entry, Scene } from "../shared/model";
import { cue, type Cue } from "../shared/scriptLayout";
import { pointed } from "./comments";
import { textDirection, type Direction } from "./direction";
import { t } from "./i18n";
import { nameMatcher } from "./names";
import type { Cursor } from "./store";

// What the scene editor draws on top of the text. None of it is saved.

/** The line and sentence being written, and the cues of a screenplay. */
export function writingGuides(screen: () => boolean) {
  return Extension.create({
    name: "writingGuides",
    addProseMirrorPlugins() {
      return [
        new Plugin({
          props: {
            decorations(state) {
              const { doc, selection } = state;
              const marks: Decoration[] = [];
              let prior: Cue = "action";
              const script = screen();
              const mode = document.documentElement.dataset.highlight;
              if (!script && mode === "Off") return null;
              doc.descendants((node, pos) => {
                if (!node.isTextblock) return;
                const active =
                  selection.head > pos && selection.head < pos + node.nodeSize;
                const attrs: Record<string, string> = {};
                if (active) attrs.class = "active-line";
                if (script) {
                  prior = cue(node.textContent, prior);
                  attrs["data-cue"] = prior;
                }
                if (active || script)
                  marks.push(Decoration.node(pos, pos + node.nodeSize, attrs));
                if (active && mode === "Sentence") {
                  const text = node.textBetween(0, node.content.size, " ", " ");
                  const head = selection.head - pos - 1;
                  for (const part of text.matchAll(
                    /[^.!?。！？]+[.!?。！？]*\s*/gu,
                  )) {
                    const start = part.index,
                      end = start + part[0].length;
                    if (
                      head >= start &&
                      (head < end ||
                        (head === text.length && end === text.length))
                    ) {
                      marks.push(
                        Decoration.inline(pos + 1 + start, pos + 1 + end, {
                          class: "active-sentence",
                        }),
                      );
                      break;
                    }
                  }
                }
                return false;
              });
              return DecorationSet.create(doc, marks);
            },
          },
        }),
      ];
    },
  });
}
/** Where other people are in this scene. */
export function presence(get: () => Cursor[]) {
  return Extension.create({
    name: "presence",
    addProseMirrorPlugins() {
      return [
        new Plugin({
          props: {
            decorations(state) {
              const marks: Decoration[] = [];
              for (const c of get()) {
                const pos = Math.min(
                    state.doc.content.size,
                    Math.max(1, c.from),
                  ),
                  end = Math.min(state.doc.content.size, c.to);
                if (end > pos)
                  marks.push(
                    Decoration.inline(pos, end, { class: "peer-range" }),
                  );
                marks.push(
                  Decoration.widget(
                    pos,
                    () => {
                      const el = document.createElement("span");
                      el.className = "peer";
                      // Everybody is called Writer until they choose a name.
                      el.dataset.name =
                        c.name === "Writer" ? t("Writer") : c.name;
                      return el;
                    },
                    { key: c.id + c.name, side: -1 },
                  ),
                );
              }
              return DecorationSet.create(state.doc, marks);
            },
          },
        }),
      ];
    },
  });
}
const finders = new WeakMap<PMNode, ReturnType<typeof locator>>();
/** Where the passage of a comment is now. */
export function placeOf(doc: PMNode, { quote, from }: Note) {
  let find = finders.get(doc);
  if (!find) {
    const blocks: Block[] = [];
    doc.descendants((node, at) => {
      if (node.isText) blocks.push({ text: node.text!, at });
    });
    finders.set(doc, (find = locator(blocks)));
  }
  return find(quote, from);
}
/** The passages that open comments are about. */
export function annotations(notes: () => Scene["comments"]) {
  let last: {
    doc?: PMNode;
    notes?: Scene["comments"];
    point?: string;
    set?: DecorationSet;
  } = {};
  return Extension.create({
    name: "annotations",
    addProseMirrorPlugins() {
      return [
        new Plugin({
          props: {
            decorations({ doc }) {
              const list = notes(),
                point = pointed.get()?.id;
              if (!list?.length) return;
              if (
                last.doc === doc &&
                last.notes === list &&
                last.point === point
              )
                return last.set;
              const marks: Decoration[] = [];
              for (const n of list) {
                const place = !n.resolved && n.quote && placeOf(doc, n);
                if (place)
                  marks.push(
                    Decoration.inline(place.from, place.to, {
                      class: "annotation",
                      title: n.author + " · " + n.body,
                      "data-comment": n.id,
                      ...(point === n.id ? { "data-current": "" } : {}),
                    }),
                  );
              }
              last = {
                doc,
                notes: list,
                point,
                set: DecorationSet.create(doc, marks),
              };
              return last.set;
            },
            handleClick(_view, _at, { target }) {
              const mark =
                target instanceof Element &&
                target.closest<HTMLElement>("[data-comment]");
              if (mark && mark.dataset.comment)
                pointed.set({ id: mark.dataset.comment, from: "text" });
              return false;
            },
          },
          view(view) {
            // Drawn again when somebody chooses a comment in a list.
            const stop = pointed.subscribe(() =>
              view.dispatch(view.state.tr.setMeta("addToHistory", false)),
            );
            return { destroy: () => void stop() };
          },
        }),
      ];
    },
  });
}
/** Names from the Codex, which open their entry. */
export function references(terms: () => Entry[], open: (id: string) => void) {
  // Decorations are recomputed only when the document or the names change.
  let last: { doc: unknown; key: string; set?: DecorationSet } = {
    doc: null,
    key: "",
  };
  return Extension.create({
    name: "references",
    addProseMirrorPlugins() {
      return [
        new Plugin({
          props: {
            decorations(state) {
              const entries = terms();
              if (!entries.length) return;
              const matcher = nameMatcher(entries);
              if (last.doc === state.doc && last.key === matcher.key)
                return last.set;
              const byId = new Map(entries.map((e) => [e.id, e]));
              const marks: Decoration[] = [];
              state.doc.descendants((node, pos) => {
                if (
                  !node.isText ||
                  node.marks.some((mark) => mark.type.name === "codexLink")
                )
                  return;
                for (const m of matcher.ranges(node.text!)) {
                  const entry = byId.get(m.ids.at(-1)!);
                  if (entry)
                    marks.push(
                      Decoration.inline(pos + m.start, pos + m.end, {
                        class: "reference",
                        "data-entry": entry.id,
                        title: entry.title,
                      }),
                    );
                }
              });
              const set = DecorationSet.create(state.doc, marks);
              last = { doc: state.doc, key: matcher.key, set };
              return set;
            },
            handleClick(_view, _pos, event) {
              const key = (event.target as HTMLElement).closest<HTMLElement>(
                "[data-entry]",
              )?.dataset.entry;
              if (key) {
                open(key);
                return true;
              }
              return false;
            },
          },
        }),
      ];
    },
  });
}

const leading = new WeakMap<PMNode, Direction | "">();
/** The direction of the first letter in a paragraph, list or table. */
function directionOf(node: PMNode): Direction | "" {
  let found = leading.get(node);
  if (found === undefined) {
    found = "";
    if (node.isTextblock) found = textDirection(node.textContent);
    else
      for (let i = 0; i < node.childCount && !found; i++)
        found = directionOf(node.child(i));
    leading.set(node, found);
  }
  return found;
}
/**
 * Every paragraph follows its own first letter, so Hebrew and English can take
 * turns. Paragraphs without letters follow the language of the project.
 */
export function directions(usual: () => Direction) {
  let last: { doc?: PMNode; usual?: Direction; set?: DecorationSet } = {};
  return Extension.create({
    name: "directions",
    addProseMirrorPlugins() {
      return [
        new Plugin({
          props: {
            decorations({ doc }) {
              const page = usual();
              if (last.doc === doc && last.usual === page) return last.set;
              const marks: Decoration[] = [];
              const visit = (
                parent: PMNode,
                start: number,
                around: Direction,
              ) =>
                parent.forEach((node, offset) => {
                  if (!node.isBlock) return;
                  const pos = start + offset,
                    dir = directionOf(node) || around;
                  if (dir !== around)
                    marks.push(
                      Decoration.node(pos, pos + node.nodeSize, { dir }),
                    );
                  if (!node.isTextblock) visit(node, pos + 1, dir);
                });
              visit(doc, 0, page);
              const set = DecorationSet.create(doc, marks);
              last = { doc, usual: page, set };
              return set;
            },
          },
        }),
      ];
    },
  });
}

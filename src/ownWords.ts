import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { knownWords, wordKey } from "../shared/dictionary";
import type { Entry } from "../shared/model";
import { blockText } from "./proofMarks";

// Short words that open many names, such as The Salt House.
const common = new Set(
  "the and for but his her its our old new one two all not you she was are".split(
    " ",
  ),
);
export type Accepted = { words: Set<string>; names: Set<string> };
/** Everything the writer already told the project about. */
export function acceptedWords(
  dictionaries: string[],
  entries: Pick<Entry, "title" | "aliases">[],
): Accepted {
  return {
    words: knownWords(dictionaries),
    names: knownWords(entries.flatMap((e) => [e.title, ...e.aliases])),
  };
}
/** Stops the browser from marking the writer's own words as misspelled. */
export function ownWords(get: () => Accepted) {
  let known: Accepted | undefined,
    ranges = new WeakMap<PMNode, [number, number][]>(),
    last: { doc: PMNode; set: DecorationSet } | undefined;
  function read(node: PMNode) {
    const found: [number, number][] = [];
    for (const m of blockText(node).matchAll(
      /[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu,
    )) {
      const key = wordKey(m[0]).replace(/'s$/, "");
      if (
        known!.words.has(key) ||
        (known!.names.has(key) &&
          key.length > 2 &&
          !common.has(key) &&
          /^\p{Lu}/u.test(m[0]))
      )
        found.push([m.index, m.index + m[0].length]);
    }
    return found;
  }
  return Extension.create({
    name: "ownWords",
    addProseMirrorPlugins() {
      return [
        new Plugin({
          props: {
            decorations(state) {
              const accepted = get();
              if (accepted !== known) {
                known = accepted;
                ranges = new WeakMap();
                last = undefined;
              }
              if (last?.doc === state.doc) return last.set;
              const marks: Decoration[] = [];
              state.doc.descendants((node, pos) => {
                if (!node.isTextblock) return;
                let list = ranges.get(node);
                if (!list) ranges.set(node, (list = read(node)));
                for (const [from, to] of list)
                  marks.push(
                    Decoration.inline(pos + 1 + from, pos + 1 + to, {
                      spellcheck: "false",
                    }),
                  );
                return false;
              });
              const set = DecorationSet.create(state.doc, marks);
              last = { doc: state.doc, set };
              return set;
            },
          },
        }),
      ];
    },
  });
}

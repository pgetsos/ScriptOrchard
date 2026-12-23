import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import {
  Plugin,
  PluginKey,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { useEffect, useState } from "react";
import type { Finding } from "../server/proof";
import { wordKey } from "../shared/dictionary";
import { footnoteOf, isFootnote, noteText } from "./footnote";
import type { Spot } from "./textPlaces";

// The findings in a scene, as marks that move along with the text. Corrections
// are editor transactions, so Undo works.

/** A finding with its place. One in a footnote is found by its number. */
export type Issue = Finding & Spot;
export type Range = { from: number; to: number; inner?: boolean };
export type ProofState = {
  /** The card is open. */
  open: boolean;
  /** Findings are marked without the card too. */
  marks: boolean;
  issues: Issue[];
  current: number;
  /** The word being typed. It is not marked until the cursor leaves it. */
  typing: Range | null;
  /** The finding that a menu was asked for, and the place in it. */
  menu: { at: number; pos: number; touch: boolean } | null;
  /** Some text is in a language that only the browser may know. */
  foreign: boolean;
  set: DecorationSet;
};
export const proofKey = new PluginKey<ProofState>("proofread");
export const none: ProofState = {
  open: false,
  marks: false,
  issues: [],
  current: 0,
  typing: null,
  menu: null,
  foreign: false,
  set: DecorationSet.empty,
};
/** Whether the browser should mark misspelled words itself. */
export function nativeSpelling(state: EditorState) {
  const s = proofKey.getState(state);
  return s ? !s.open && (!s.marks || s.foreign) : !marksFindings();
}
/** Findings with the same key are fixed, ignored or accepted together. */
export const keyOf = (x: Finding) =>
  (x.kind === "grammar" ? "grammar:" : "") + wordKey(x.word);

/** Inline leaves count as one character, so offsets equal positions. */
const leaf = (node: PMNode) =>
  node.type.name === "hardBreak" ? "\n" : "\ufffc";
export const blockText = (node: PMNode) =>
  node.textBetween(0, node.content.size, undefined, leaf);

/** A paragraph and where its text starts, or a footnote and where it stands. */
type Block = { node: PMNode; pos: number; inner?: boolean };
/** The texts that can hold findings. */
export function textBlocks(doc: PMNode) {
  const blocks: Block[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return;
    if (!node.type.spec.code) blocks.push({ node, pos: pos + 1 });
    node.forEach((child, offset) => {
      if (isFootnote(child))
        blocks.push({
          node: noteText(child.type.schema, footnoteOf(child).html),
          pos: pos + 1 + offset,
          inner: true,
        });
    });
    return false;
  });
  return blocks;
}
export function readText(blocks: Block[]) {
  const starts: number[] = [];
  let text = "";
  for (const { node } of blocks) {
    starts.push(text.length);
    text += blockText(node) + "\n";
  }
  return {
    text,
    place(at: number, length: number): Spot {
      const i = starts.findLastIndex((x) => x <= at);
      const { pos, inner } = blocks[i],
        from = at - starts[i],
        to = from + length;
      return inner
        ? { from: pos, to: pos + 1, inner: { kind: "note", from, to } }
        : { from: pos + from, to: pos + to };
    },
  };
}
const letter = /[\p{L}\p{M}'’]/u;
/** Whether a finding is still there, and not part of a longer word by now. */
export function stands(doc: PMNode, { from, to, word, inner }: Issue) {
  if (to <= from) return false;
  let text: string, start: number;
  if (inner) {
    const node = doc.nodeAt(from);
    if (!node || !isFootnote(node)) return false;
    text = blockText(noteText(node.type.schema, footnoteOf(node).html));
    start = inner.from;
  } else {
    const at = doc.resolve(from);
    text = blockText(at.parent);
    start = at.parentOffset;
  }
  if (text.slice(start, start + word.length) !== word) return false;
  if (!inner && to - from !== word.length) return false;
  const joined = (i: number) => /[\p{L}\p{M}]/u.test(text[i] ?? "");
  return !(
    (joined(start) && joined(start - 1)) ||
    (joined(start + word.length - 1) && joined(start + word.length))
  );
}
/** The word at the cursor, when this change was made there. */
function typedWord(tr: Transaction): Range | undefined {
  const { empty, $head, head } = tr.selection;
  if (!empty || !$head.parent.isTextblock) return;
  const here = tr.mapping.maps.some((map, i) => {
    let found = false;
    const later = tr.mapping.slice(i + 1);
    map.forEach((_from, _to, from, to) => {
      found ||= later.map(from, -1) <= head && later.map(to, 1) >= head;
    });
    return found;
  });
  if (!here) return;
  const text = blockText($head.parent);
  let from = $head.parentOffset,
    to = from;
  while (from && letter.test(text[from - 1])) from--;
  while (letter.test(text[to] ?? "")) to++;
  return { from: $head.start() + from, to: $head.start() + to };
}
/** The findings to show: all in a review, else those the cursor has left. */
export const shown = ({ open, typing, issues }: ProofState) =>
  open || !typing
    ? issues
    : issues.filter((x) => x.from > typing.to || x.to < typing.from);
function decorate(doc: PMNode, state: ProofState) {
  if (!state.open && !state.marks) return DecorationSet.empty;
  const current = state.open ? state.issues[state.current] : undefined;
  return DecorationSet.create(
    doc,
    shown(state).map((x) =>
      Decoration.inline(x.from, x.to, {
        class:
          "proof-mark proof-" +
          x.kind +
          (state.open ? " proof-review" : "") +
          (x === current ? " proof-current" : ""),
      }),
    ),
  );
}
export function proofPlugin() {
  let touch = false;
  return new Plugin<ProofState>({
    key: proofKey,
    state: {
      init: () => none,
      apply(tr, old) {
        const meta = tr.getMeta(proofKey) as Partial<ProofState> | undefined;
        if (!meta && !tr.docChanged && !(tr.selectionSet && old.typing))
          return old;
        const next = { ...old, ...meta };
        if (tr.docChanged) {
          const kept: Issue[] = [];
          let before = 0;
          next.issues.forEach((x, i) => {
            const moved = {
              ...x,
              from: tr.mapping.map(x.from, 1),
              to: tr.mapping.map(x.to, -1),
            };
            if (stands(tr.doc, moved)) kept.push(moved);
            else if (i < next.current) before++;
          });
          next.issues = kept;
          next.current -= before;
          next.menu = null;
          next.typing =
            typedWord(tr) ??
            (old.typing && {
              from: tr.mapping.map(old.typing.from, -1),
              to: tr.mapping.map(old.typing.to, 1),
            });
        } else if (tr.selectionSet && next.typing) {
          const { head } = tr.selection;
          if (head < next.typing.from || head > next.typing.to)
            next.typing = null;
        }
        next.current = Math.max(
          0,
          Math.min(next.current, next.issues.length - 1),
        );
        next.set = decorate(tr.doc, next);
        return next;
      },
    },
    props: {
      decorations: (state) => proofKey.getState(state)?.set,
      handleClick(view, pos) {
        const s = proofKey.getState(view.state);
        const issue = s && findingAt(s, pos);
        if (!issue || !(s.open || touch)) return false;
        view.dispatch(
          view.state.tr.setMeta(proofKey, {
            current: s.issues.indexOf(issue),
            // As phones do: a tap on a marked word offers corrections.
            menu: s.open ? null : { at: issue.from, pos, touch: true },
          }),
        );
        return false;
      },
      handleDOMEvents: {
        pointerdown(_view, event) {
          touch = event.pointerType === "touch";
        },
        // Clicking elsewhere on the page leaves the word as well.
        blur(view) {
          if (proofKey.getState(view.state)?.typing)
            view.dispatch(view.state.tr.setMeta(proofKey, { typing: null }));
        },
        contextmenu(view, event) {
          const s = proofKey.getState(view.state);
          // Selected text and Shift keep the usual menu, with Copy and Paste.
          if (!s || event.shiftKey || !view.editable) return false;
          const { empty, head } = view.state.selection;
          // The menu key asks for the word at the cursor.
          const pos =
            event.button === 2
              ? view.posAtCoords({ left: event.clientX, top: event.clientY })
                  ?.pos
              : head;
          const issue =
            pos === undefined || !(s.open || s.marks)
              ? undefined
              : s.issues.find((x) => x.from <= pos && x.to >= pos);
          const { from, to } = view.state.selection;
          if (!issue || (!empty && pos! >= from && pos! <= to)) return false;
          event.preventDefault();
          view.dispatch(
            view.state.tr.setMeta(proofKey, {
              menu: { at: issue.from, pos: pos!, touch: false },
              current: s.issues.indexOf(issue),
            }),
          );
          return true;
        },
      },
    },
  });
}
/** The marked finding at a place in the text. */
const findingAt = (s: ProofState, pos: number) =>
  s.open || s.marks
    ? shown(s).find((x) => x.from <= pos && x.to >= pos)
    : undefined;

export function send(editor: Editor, meta: Partial<ProofState>) {
  if (!editor.isDestroyed)
    editor.view.dispatch(editor.state.tr.setMeta(proofKey, meta));
}
/** Scroll the current finding into view once it is drawn. */
export function reveal(editor: Editor) {
  requestAnimationFrame(() => {
    if (!editor.isDestroyed)
      editor.view.dom
        .querySelector(".proof-current")
        ?.scrollIntoView({ block: "center" });
  });
}
export const marksFindings = () => localStorage.getItem("proof") !== "off";
export const useProof = (editor: Editor) => {
  const [, rerender] = useState(0);
  useEffect(() => {
    const refresh = () => rerender((n) => n + 1);
    editor.on("transaction", refresh);
    return () => void editor.off("transaction", refresh);
  }, [editor]);
  return (!editor.isDestroyed && proofKey.getState(editor.state)) || none;
};

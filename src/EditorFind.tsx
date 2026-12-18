import "./writing-tools.css";
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import {
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
} from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { compile, expand, matchesIn, validate, type FindOptions } from "./find";

// Ctrl+F / Ctrl+H in the scene editor. Matches are highlighted with
// decorations and replaced through editor transactions, so Undo works.

type Hit = { from: number; to: number; m: RegExpExecArray };
type FindState = {
  re: RegExp | null;
  current: number;
  hits: Hit[];
  set: DecorationSet;
};
export const findKey = new PluginKey<FindState>("sceneFind");

function collect(doc: PMNode, re: RegExp | null) {
  const hits: Hit[] = [];
  if (!re) return hits;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return;
    // One character per inline leaf keeps offsets equal to positions.
    const text = node.textBetween(0, node.content.size, undefined, "\ufffc");
    for (const m of matchesIn(text, re, 5000 - hits.length))
      hits.push({
        from: pos + 1 + m.index,
        to: pos + 1 + m.index + m[0].length,
        m,
      });
    return false;
  });
  return hits;
}
function decorate(doc: PMNode, hits: Hit[], current: number) {
  return DecorationSet.create(
    doc,
    hits.map((h, i) =>
      Decoration.inline(h.from, h.to, {
        class: i === current ? "find-match find-current" : "find-match",
      }),
    ),
  );
}
export function findPlugin() {
  return new Plugin<FindState>({
    key: findKey,
    state: {
      init: () => ({
        re: null,
        current: 0,
        hits: [],
        set: DecorationSet.empty,
      }),
      apply(tr, old, _prev, state) {
        const meta = tr.getMeta(findKey) as
          { re?: RegExp | null; current?: number } | undefined;
        if (!meta && (!tr.docChanged || (!old.re && !old.hits.length)))
          return old;
        const re = meta && "re" in meta ? (meta.re ?? null) : old.re;
        const hits =
          !meta?.re && !tr.docChanged && re === old.re
            ? old.hits
            : collect(state.doc, re);
        let current = meta?.current ?? old.current;
        if (!hits.length) current = 0;
        else current = ((current % hits.length) + hits.length) % hits.length;
        return { re, current, hits, set: decorate(state.doc, hits, current) };
      },
    },
    props: {
      decorations: (state) => findKey.getState(state)?.set,
    },
  });
}
const findState = (state: EditorState) => findKey.getState(state);

/** Find and replace bar for one scene editor. */
export function SceneFind({
  editor,
  open,
  replace,
  close,
}: {
  editor: Editor;
  open: boolean;
  replace: boolean;
  close: () => void;
}) {
  const [query, setQuery] = useState(""),
    [replacement, setReplacement] = useState(""),
    [options, setOptions] = useState<FindOptions>({}),
    [, rerender] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const visible = useRef(open);
  visible.current = open;
  useEffect(() => {
    if (editor.isDestroyed) return;
    editor.registerPlugin(findPlugin());
    const refresh = () => {
      if (visible.current) rerender((n) => n + 1);
    };
    editor.on("transaction", refresh);
    return () => {
      editor.off("transaction", refresh);
      if (!editor.isDestroyed) editor.unregisterPlugin(findKey);
    };
  }, [editor]);
  const error = validate(query, options);
  function reveal(index: number, select = true) {
    const s = findState(editor.state);
    if (!s?.hits.length) return;
    const i = ((index % s.hits.length) + s.hits.length) % s.hits.length;
    let tr = editor.state.tr.setMeta(findKey, { current: i });
    if (select)
      tr = tr.setSelection(
        TextSelection.create(editor.state.doc, s.hits[i].from, s.hits[i].to),
      );
    editor.view.dispatch(tr);
    requestAnimationFrame(() =>
      editor.view.dom
        .querySelector(".find-current")
        ?.scrollIntoView({ block: "center" }),
    );
  }
  useEffect(() => {
    if (editor.isDestroyed || !findState(editor.state)) return;
    const re = open && !error ? compile(query, options) : null;
    editor.view.dispatch(editor.state.tr.setMeta(findKey, { re, current: 0 }));
    if (re) reveal(0, false);
  }, [
    open,
    query,
    options.matchCase,
    options.wholeWord,
    options.regex,
    editor,
  ]);
  useEffect(() => {
    if (open) {
      input.current?.focus();
      input.current?.select();
    }
  }, [open, replace]);
  if (!open || editor.isDestroyed) return null;
  const state = findState(editor.state);
  const hits = state?.hits || [];
  const current = state?.current || 0;
  /** Enter selects the highlighted match first, then moves on. */
  function step(back: boolean) {
    const hit = hits[current],
      { from, to } = editor.state.selection;
    const onHit = hit && hit.from === from && hit.to === to;
    reveal(onHit ? current + (back ? -1 : 1) : current);
  }
  function replaceOne() {
    const s = findState(editor.state);
    const hit = s?.hits[s.current];
    if (!hit || !editor.isEditable) return;
    const text = expand(replacement, hit.m, options.regex);
    const tr = editor.state.tr;
    if (text) tr.insertText(text, hit.from, hit.to);
    else tr.delete(hit.from, hit.to);
    editor.view.dispatch(tr.setMeta(findKey, { current: s!.current }));
    reveal(findState(editor.state)!.current, false);
  }
  function replaceAll() {
    const s = findState(editor.state);
    if (!s?.hits.length || !editor.isEditable) return;
    const tr = editor.state.tr;
    for (const hit of [...s.hits].reverse()) {
      const text = expand(replacement, hit.m, options.regex);
      if (text) tr.insertText(text, hit.from, hit.to);
      else tr.delete(hit.from, hit.to);
    }
    editor.view.dispatch(tr);
  }
  const toggle = (k: keyof FindOptions, label: string, text: string) => (
    <button
      type="button"
      aria-pressed={!!options[k]}
      title={label}
      aria-label={label}
      onClick={() => setOptions({ ...options, [k]: !options[k] })}
    >
      {text}
    </button>
  );
  return (
    <div
      className="find-bar"
      role="search"
      aria-label="Find in scene"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          close();
          editor.commands.focus();
        }
      }}
    >
      <div className="find-row">
        <input
          ref={input}
          type="search"
          aria-label="Find in scene"
          placeholder="Find in scene"
          aria-invalid={!!error}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              step(e.shiftKey);
            }
          }}
        />
        <output aria-live="polite">
          {error ||
            (query
              ? hits.length
                ? current + 1 + " of " + hits.length
                : "No matches"
              : "")}
        </output>
        {toggle("matchCase", "Match case", "Aa")}
        {toggle("wholeWord", "Whole word", "W")}
        {toggle("regex", "Regular expression", ".*")}
        <button
          type="button"
          title="Previous match"
          aria-label="Previous match"
          disabled={!hits.length}
          onClick={() => step(true)}
        >
          <ChevronUp />
        </button>
        <button
          type="button"
          title="Next match"
          aria-label="Next match"
          disabled={!hits.length}
          onClick={() => step(false)}
        >
          <ChevronDown />
        </button>
        <button
          type="button"
          title="Close find"
          aria-label="Close find"
          onClick={() => {
            close();
            editor.commands.focus();
          }}
        >
          <X />
        </button>
      </div>
      {replace && editor.isEditable && (
        <div className="find-row">
          <input
            aria-label="Replace in scene"
            placeholder="Replace with"
            value={replacement}
            onChange={(e) => setReplacement(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                replaceOne();
              }
            }}
          />
          <button type="button" disabled={!hits.length} onClick={replaceOne}>
            Replace
          </button>
          <button type="button" disabled={!hits.length} onClick={replaceAll}>
            Replace all
          </button>
        </div>
      )}
    </div>
  );
}

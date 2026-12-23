import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import {
  NodeSelection,
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
} from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { compile, eachMatch, expand, validate, type FindOptions } from "./find";
import { createFinder, Superseded } from "./finder";
import type { Hit as PatternHit } from "./find.worker";
import { pressed } from "./desk";
import { composing } from "./keys";
import { replaceSpot, spotOf, textPlaces, type Spot } from "./textPlaces";
import { t } from "./i18n";

// Ctrl+F / Ctrl+H in the scene editor. Matches are highlighted with
// decorations and replaced through editor transactions, so Undo works.
// Plain text is found at once. Patterns people write are tried in a worker,
// where one that never ends can be stopped.

/** A match, and the text it is in, which a pattern can use. */
type Hit = Spot & { m?: RegExpExecArray; text: string };
type FindState = {
  re: RegExp | null;
  current: number;
  hits: Hit[];
  /** The text changed since the pattern was tried. */
  stale: boolean;
  set: DecorationSet;
};
type Change = { re?: RegExp | null; hits?: Hit[]; current?: number };
export const findKey = new PluginKey<FindState>("sceneFind");

function collect(doc: PMNode, re: RegExp | null) {
  const hits: Hit[] = [];
  if (re)
    for (const place of textPlaces(doc))
      eachMatch(place.text, re, (m) => {
        hits.push({
          ...spotOf(place, m.index, m[0].length),
          text: place.text,
        });
      });
  return hits;
}
/** The matches near the current one. Thousands more would slow down typing. */
const drawn = 1000;
function decorate(doc: PMNode, hits: Hit[], current: number) {
  const first = Math.max(0, current - drawn);
  return DecorationSet.create(
    doc,
    hits.slice(first, current + drawn).map((h, i) => {
      const look = {
        class: first + i === current ? "find-match find-current" : "find-match",
      };
      return h.inner?.kind === "description"
        ? Decoration.node(h.from, h.from + sizeAt(doc, h.from), look)
        : Decoration.inline(h.from, h.to, look);
    }),
  );
}
const sizeAt = (doc: PMNode, pos: number) => doc.nodeAt(pos)?.nodeSize ?? 1;
/** Selects the words, or the footnote or picture that holds them. */
const selectionOf = (doc: PMNode, { from, to, inner }: Hit) =>
  inner ? NodeSelection.create(doc, from) : TextSelection.create(doc, from, to);
export function findPlugin() {
  return new Plugin<FindState>({
    key: findKey,
    state: {
      init: () => ({
        re: null,
        current: 0,
        hits: [],
        stale: false,
        set: DecorationSet.empty,
      }),
      apply(tr, old, _prev, state) {
        const meta = tr.getMeta(findKey) as Change | undefined;
        if (!meta && (!tr.docChanged || (!old.re && !old.hits.length)))
          return old;
        const re = meta && "re" in meta ? (meta.re ?? null) : old.re;
        let { hits, stale } = old;
        if (meta?.hits || (meta && "re" in meta)) {
          hits = meta.hits ?? collect(state.doc, re);
          stale = false;
        } else if (tr.docChanged) {
          if (re) hits = collect(state.doc, re);
          else {
            hits = hits
              .map((h) => ({
                ...h,
                from: tr.mapping.map(h.from, 1),
                to: tr.mapping.map(h.to, -1),
              }))
              .filter((h) => h.to > h.from);
            stale = true;
          }
        }
        let current = meta?.current ?? old.current;
        if (!hits.length) current = 0;
        else current = ((current % hits.length) + hits.length) % hits.length;
        const set = decorate(state.doc, hits, current);
        return { re, current, hits, stale, set };
      },
    },
    props: {
      decorations: (state) => findKey.getState(state)?.set,
    },
  });
}
const findState = (state: EditorState) => findKey.getState(state);

type Bar = {
  open: boolean;
  replace: boolean;
  /** Counts the times someone asked for it, also while it is open. */
  asked: number;
  close: () => void;
};
/** Opens and closes the bar, and puts the focus back where it was. */
export function useSceneFind(editor: Editor | null, main: boolean) {
  const [state, set] = useState({ open: false, replace: false, asked: 0 });
  const opener = useRef<Element | null>(null);
  function open(replace: boolean) {
    if (!state.open) opener.current = document.activeElement;
    set({ open: true, replace, asked: state.asked + 1 });
  }
  function close() {
    set({ ...state, open: false, replace: false });
    const back = opener.current;
    if (!editor || editor.isDestroyed) return;
    if (
      back instanceof HTMLElement &&
      back.isConnected &&
      !back.contains(editor.view.dom) &&
      !editor.view.dom.contains(back)
    )
      back.focus({ preventScroll: true });
    else if (editor.isEditable) editor.commands.focus();
    else editor.view.dom.focus({ preventScroll: true });
  }
  function press(e: KeyboardEvent) {
    const replace = pressed(e, "replace");
    if (e.defaultPrevented || (!replace && !pressed(e, "find"))) return;
    e.preventDefault();
    open(replace);
  }
  // The shortcut also works before anything has the focus.
  const elsewhere = useEffectEvent((e: KeyboardEvent) => {
    const at = document.activeElement;
    if (
      main &&
      editor &&
      !editor.isDestroyed &&
      (!at || at.contains(editor.view.dom)) &&
      !document.querySelector("dialog[open]")
    )
      press(e);
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => elsewhere(e);
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return {
    open,
    onKeyDown: (e: ReactKeyboardEvent) => press(e.nativeEvent),
    bar: { ...state, close } satisfies Bar,
  };
}

/** Find and replace bar for one scene editor. */
export function SceneFind({
  editor,
  open,
  replace,
  asked,
  close,
}: Bar & { editor: Editor }) {
  const [query, setQuery] = useState(""),
    [replacement, setReplacement] = useState(""),
    [options, setOptions] = useState<FindOptions>({}),
    [problem, setProblem] = useState(""),
    [searching, setSearching] = useState(false),
    [, rerender] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const visible = useRef(open);
  visible.current = open;
  const [finder] = useState(() => createFinder());
  useEffect(() => () => finder.stop(), [finder]);
  const error = validate(query, options);
  // A pattern that took too long isn't tried again until it changes.
  const again = useEffectEvent(() => {
    if (options.regex && query && !error && !problem) void tryPattern(false);
  });
  useEffect(() => {
    if (editor.isDestroyed) return;
    editor.registerPlugin(findPlugin());
    let timer = 0;
    // Marks that appear under an input method would break off its word.
    const retry = () => {
      if (editor.isDestroyed) return;
      if (editor.view.composing) timer = window.setTimeout(retry, 200);
      else again();
    };
    const refresh = () => {
      if (!visible.current) return;
      rerender((n) => n + 1);
      if (!findState(editor.state)?.stale) return;
      clearTimeout(timer);
      timer = window.setTimeout(retry, 200);
    };
    editor.on("transaction", refresh);
    return () => {
      clearTimeout(timer);
      editor.off("transaction", refresh);
      if (!editor.isDestroyed) editor.unregisterPlugin(findKey);
    };
  }, [editor]);
  function reveal(index: number, select = true) {
    const s = findState(editor.state);
    if (!s?.hits.length) return;
    const i = ((index % s.hits.length) + s.hits.length) % s.hits.length;
    let tr = editor.state.tr.setMeta(findKey, { current: i });
    if (select) tr = tr.setSelection(selectionOf(editor.state.doc, s.hits[i]));
    editor.view.dispatch(tr);
    requestAnimationFrame(() => {
      if (!editor.isDestroyed)
        editor.view.dom
          .querySelector(".find-current")
          ?.scrollIntoView({ block: "center" });
    });
  }
  const change = (meta: Change) =>
    editor.view.dispatch(editor.state.tr.setMeta(findKey, meta));
  async function tryPattern(show: boolean) {
    const { doc } = editor.state,
      list = textPlaces(doc);
    setSearching(true);
    try {
      const found: PatternHit[] = await finder.ask({
        type: "paragraphs",
        query,
        options,
        texts: list.map((x) => x.text),
      });
      setSearching(false);
      // The text changed meanwhile, which starts another search.
      if (editor.isDestroyed || !editor.state.doc.eq(doc)) return;
      const hits = found.map(({ text, at, groups, names }) => {
        const m = Object.assign(groups as string[], {
          index: at,
          input: list[text].text,
          groups: names,
        }) as RegExpExecArray;
        const place = list[text];
        return { ...spotOf(place, at, m[0].length), text: place.text, m };
      });
      change({ hits, ...(show ? { current: 0 } : {}) });
      if (show) reveal(0, false);
    } catch (e) {
      if (e instanceof Superseded) return;
      setSearching(false);
      setProblem((e as Error).message);
      if (!editor.isDestroyed) change({ hits: [] });
    }
  }
  const find = useEffectEvent(() => {
    if (editor.isDestroyed || !findState(editor.state)) return;
    finder.stop();
    setProblem("");
    setSearching(false);
    if (open && !error && query && options.regex) {
      change({ re: null, hits: [], current: 0 });
      void tryPattern(true);
      return;
    }
    const re = open && !error ? compile(query, options) : null;
    change({ re, current: 0 });
    if (re) reveal(0, false);
  });
  useEffect(() => find(), [open, query, options, editor]);
  useEffect(() => {
    if (open) {
      input.current?.focus();
      input.current?.select();
    }
  }, [open, replace, asked]);
  if (!open || editor.isDestroyed) return null;
  const state = findState(editor.state);
  const hits = state?.hits || [];
  // Only replace what is known to match the text as it is now.
  const ready = !!hits.length && !state?.stale && !searching;
  const current = state?.current || 0;
  /** Enter selects the highlighted match first, then moves on. */
  function step(back: boolean) {
    const hit = hits[current],
      { doc, selection } = editor.state;
    const onHit = hit && selection.eq(selectionOf(doc, hit));
    reveal(onHit ? current + (back ? -1 : 1) : current);
  }
  const written = ({ m }: Hit) =>
    m ? expand(replacement, m, options.regex) : replacement;
  function replaceOne() {
    const s = findState(editor.state);
    const hit = s?.hits[s.current];
    if (!hit || s?.stale || !editor.isEditable) return;
    const tr = editor.state.tr;
    replaceSpot(tr, hit, written(hit));
    editor.view.dispatch(tr.setMeta(findKey, { current: s!.current }));
    reveal(findState(editor.state)!.current, false);
  }
  function replaceAll() {
    const s = findState(editor.state);
    if (!s?.hits.length || s.stale || !editor.isEditable) return;
    const tr = editor.state.tr;
    for (const hit of [...s.hits].reverse()) replaceSpot(tr, hit, written(hit));
    editor.view.dispatch(tr);
  }
  const inside = hits[current]?.inner,
    aside = inside && hits[current].text;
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
      aria-label={t("Find in scene")}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || composing(e)) return;
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
    >
      <div className="find-row">
        <input
          ref={input}
          type="search"
          aria-label={t("Find in scene")}
          placeholder={t("Find in scene")}
          aria-invalid={!!(error || problem)}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !composing(e)) {
              e.preventDefault();
              step(e.shiftKey);
            }
          }}
        />
        <output aria-live="polite">
          {t(error || problem) ||
            (query
              ? hits.length
                ? t("{n} of {total}", {
                    n: current + 1,
                    total: hits.length,
                  })
                : searching
                  ? t("Searching…")
                  : t("No matches")
              : "")}
        </output>
        {toggle("matchCase", t("Match case"), "Aa")}
        {toggle("wholeWord", t("Whole word"), "W")}
        {toggle("regex", t("Regular expression"), ".*")}
        <button
          type="button"
          title={t("Previous match")}
          aria-label={t("Previous match")}
          disabled={!hits.length}
          onClick={() => step(true)}
        >
          <ChevronUp />
        </button>
        <button
          type="button"
          title={t("Next match")}
          aria-label={t("Next match")}
          disabled={!hits.length}
          onClick={() => step(false)}
        >
          <ChevronDown />
        </button>
        <button
          type="button"
          title={t("Close find")}
          aria-label={t("Close find")}
          onClick={close}
        >
          <X />
        </button>
      </div>
      {inside && (
        <p className="find-aside">
          {inside.kind === "note"
            ? t("In a footnote:")
            : t("In the description of a picture:")}{" "}
          {aside!.slice(Math.max(0, inside.from - 40), inside.from)}
          <mark>{aside!.slice(inside.from, inside.to)}</mark>
          {aside!.slice(inside.to, inside.to + 60)}
        </p>
      )}
      {replace && editor.isEditable && (
        <div className="find-row">
          <input
            aria-label={t("Replace in scene")}
            placeholder={t("Replace with")}
            value={replacement}
            onChange={(e) => setReplacement(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !composing(e)) {
                e.preventDefault();
                replaceOne();
              }
            }}
          />
          <button type="button" disabled={!ready} onClick={replaceOne}>
            {t("Replace")}
          </button>
          <button type="button" disabled={!ready} onClick={replaceAll}>
            {t("Replace all")}
          </button>
        </div>
      )}
    </div>
  );
}

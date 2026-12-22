import "./writing-tools.css";
import { Extension, type Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import {
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import { Mapping } from "@tiptap/pm/transform";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Plus,
  SpellCheck,
  X,
} from "lucide-react";
import type { Entry } from "../shared/model";
import type { Finding } from "../server/proof";
import {
  changeWords,
  knownWords,
  readWords,
  wordKey,
} from "../shared/dictionary";
import {
  languageName,
  languages,
  readLanguages,
  type Language,
} from "../shared/languages";
import { api, book, type Studio } from "./store";
import { Group, MenuPanel, notify } from "./ui";

// Proofreading marks findings in the scene once the cursor leaves them. A menu
// on each mark corrects it, and a card above the footer steps through them all.
// Fixes are editor transactions, so Undo works.

type Issue = Finding & { from: number; to: number };
type Range = { from: number; to: number };
type ProofState = {
  /** The card is open. */
  open: boolean;
  /** Findings are marked without the card too. */
  marks: boolean;
  issues: Issue[];
  current: number;
  /** The word being typed. It is not marked until the cursor leaves it. */
  typing: Range | null;
  /** Where a menu of corrections was asked for. */
  menu: { at: number; touch: boolean } | null;
  /** Some text is in a language that only the browser may know. */
  foreign: boolean;
  set: DecorationSet;
};
const proofKey = new PluginKey<ProofState>("proofread");
const none: ProofState = {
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
const keyOf = (x: Finding) =>
  (x.kind === "grammar" ? "grammar:" : "") + wordKey(x.word);

/** Inline leaves count as one character, so offsets equal positions. */
const leaf = (node: PMNode) =>
  node.type.name === "hardBreak" ? "\n" : "\ufffc";
const blockText = (node: PMNode) =>
  node.textBetween(0, node.content.size, undefined, leaf);

type Block = { node: PMNode; pos: number };
/** The paragraphs that can hold findings, with where their text starts. */
function textBlocks(doc: PMNode) {
  const blocks: Block[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return;
    if (!node.type.spec.code) blocks.push({ node, pos: pos + 1 });
    return false;
  });
  return blocks;
}
function readText(blocks: Block[]) {
  const starts: number[] = [];
  let text = "";
  for (const { node } of blocks) {
    starts.push(text.length);
    text += blockText(node) + "\n";
  }
  return {
    text,
    place(at: number) {
      const i = starts.findLastIndex((x) => x <= at);
      return blocks[i].pos + at - starts[i];
    },
  };
}
const letter = /[\p{L}\p{M}'’]/u;
/** Whether a finding is still there, and not part of a longer word by now. */
function stands(doc: PMNode, { from, to, word }: Issue) {
  if (to <= from || doc.textBetween(from, to, undefined, leaf) !== word)
    return false;
  const at = doc.resolve(from),
    text = blockText(at.parent),
    start = at.parentOffset;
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
const shown = ({ open, typing, issues }: ProofState) =>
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
function proofPlugin() {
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
            menu: s.open ? null : { at: issue.from, touch: true },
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
              menu: { at: issue.from, touch: false },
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

function send(editor: Editor, meta: Partial<ProofState>) {
  if (!editor.isDestroyed)
    editor.view.dispatch(editor.state.tr.setMeta(proofKey, meta));
}
/** Scroll the current finding into view once it is drawn. */
function reveal(editor: Editor) {
  requestAnimationFrame(() => {
    if (!editor.isDestroyed)
      editor.view.dom
        .querySelector(".proof-current")
        ?.scrollIntoView({ block: "center" });
  });
}
const marksFindings = () => localStorage.getItem("proof") !== "off";
const useProof = (editor: Editor) => {
  const [, rerender] = useState(0);
  useEffect(() => {
    const refresh = () => rerender((n) => n + 1);
    editor.on("transaction", refresh);
    return () => void editor.off("transaction", refresh);
  }, [editor]);
  return (!editor.isDestroyed && proofKey.getState(editor.state)) || none;
};

export function ProofreadButton({ s, editor }: { s: Studio; editor: Editor }) {
  const state = useProof(editor);
  const n = state.marks || state.open ? shown(state).length : 0;
  const found = n === 1 ? "1 finding" : n + " findings";
  return (
    <button
      className="proof-open"
      title={"Proofread (F7)" + (n ? " · " + found : "")}
      aria-label={"Proofread" + (n ? ", " + found : "")}
      aria-pressed={s.proofing}
      onClick={() => s.proofread(!s.proofing)}
    >
      <SpellCheck />
      {!!n && <span className="proof-count">{n > 99 ? "99+" : n}</span>}
    </button>
  );
}

const suggested = new Map<string, string[]>();
/** A word can have other corrections in another language. */
const wordIn = (x?: Issue) => (x && !x.fixes ? x.lang + ":" + x.word : "");
async function lookUp(key: string, signal?: AbortSignal) {
  if (suggested.has(key)) return;
  const at = key.indexOf(":");
  const body = { lang: key.slice(0, at), word: key.slice(at + 1) };
  suggested.set(key, await api("proof/word", "POST", body, signal));
}
/** Corrections for one finding, or undefined while they load. */
function useFixes(issue?: Issue, next?: Issue) {
  const [, loaded] = useState(0);
  const word = wordIn(issue),
    ahead = wordIn(next);
  useEffect(() => {
    if (!word || suggested.has(word)) return;
    const ctl = new AbortController();
    lookUp(word, ctl.signal)
      .catch(() => {
        // Ignoring and accepting still work without suggestions.
        if (!ctl.signal.aborted) suggested.set(word, []);
      })
      .finally(() => {
        if (!ctl.signal.aborted) loaded((n) => n + 1);
      });
    return () => ctl.abort();
  }, [word]);
  const ready = !word || suggested.has(word);
  useEffect(() => {
    if (ready && ahead) void lookUp(ahead).catch(() => {});
  }, [ready, ahead]);
  return issue?.fixes ?? (word ? suggested.get(word) : undefined);
}
/** Give a correction the capitals of the word it replaces. */
function matchCase(fix: string, from: string, word: string) {
  if (word.length > 1 && word === word.toUpperCase()) return fix.toUpperCase();
  if (/^\p{Lu}/u.test(word)) return fix[0].toUpperCase() + fix.slice(1);
  return /^\p{Lu}/u.test(from) ? fix[0].toLowerCase() + fix.slice(1) : fix;
}

/** Languages as a sentence has them: Greek and English. */
const namesOf = (codes: Language[]) =>
  new Intl.ListFormat("en").format([
    ...new Set(
      codes.map((code) =>
        // Recognised Portuguese is checked in both spellings.
        code.startsWith("pt") && codes.includes("pt") && codes.includes("pt-pt")
          ? "Portuguese"
          : languageName(code),
      ),
    ),
  ]);
const kinds = {
  spelling: "Spelling",
  name: "Unknown word",
  grammar: "Grammar",
};
const ignoredKey = "proof-ignored:" + book;
function readIgnored(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(ignoredKey) || "[]"));
  } catch {
    return new Set();
  }
}

export function Proofread({
  s,
  editor,
  second,
  next,
}: {
  s: Studio;
  editor: Editor;
  /** The second editor has marks and corrections, but no card. */
  second?: boolean;
  /** Opens the following scene, if there is one. */
  next?: () => void;
}) {
  const { proofread } = s,
    open = s.proofing && !second;
  const state = useProof(editor);
  const { issues, current } = state;
  const issue = issues[current] as Issue | undefined;
  const asked = state.menu
    ? issues.find((x) => x.from === state.menu!.at)
    : undefined;
  const [failed, fail] = useState(false),
    [attempt, retry] = useState(0),
    [everywhere, all] = useState(false),
    [hidden, hide] = useState<string[]>([]),
    [cut, shorten] = useState(false),
    [checkedIn, setCheckedIn] = useState<Language[]>([]);
  const ignored = useRef(readIgnored());
  const checked = useRef<PMNode>(undefined);
  const card = useRef<HTMLElement>(null);
  // Where focus goes after a fix, once the next finding is on screen.
  const refocus = useRef(false);
  const marks = marksFindings();
  const chosen = (s.p.proofLanguages ?? []).join();
  const { entries, dictionary } = s.p;
  const vocabulary = useMemo(
    () =>
      [
        ...s.dictionary,
        ...(dictionary ?? []),
        ...entries.flatMap((x) => [x.title, ...x.aliases]),
      ].join("\n"),
    [s.dictionary, dictionary, entries],
  );

  useEffect(() => {
    if (editor.isDestroyed) return;
    editor.registerPlugin(proofPlugin());
    return () => {
      if (!editor.isDestroyed) editor.unregisterPlugin(proofKey);
    };
  }, [editor]);
  useEffect(() => send(editor, { marks }), [marks, editor]);
  useEffect(() => {
    send(editor, { open });
    if (!open) return;
    card.current?.focus({ preventScroll: true });
    reveal(editor);
  }, [open, editor]);

  /** Shows new findings, for the whole scene or for some of its paragraphs. */
  const publish = useEffectEvent(
    (found: Issue[], meta: Partial<ProofState>, within?: Range[]) => {
      const old = proofKey.getState(editor.state) ?? none;
      const here = old.issues[old.current]?.from ?? 0;
      ignored.current = readIgnored();
      const kept = old.issues.filter((x) =>
        within?.every((r) => x.to <= r.from || x.from >= r.to),
      );
      const list = [
        ...(within ? kept : []),
        ...found.filter((x) => !ignored.current.has(keyOf(x))),
      ].sort((a, b) => a.from - b.from);
      const at = list.findIndex((x) => x.from >= here);
      const quiet = found.map(keyOf).filter((k) => ignored.current.has(k));
      hide((before) => [...new Set([...(within ? before : []), ...quiet])]);
      send(editor, {
        ...meta,
        issues: list,
        current: at < 0 ? list.length - 1 : at,
      });
      if (open && !old.issues.length) reveal(editor);
    },
  );
  const reviewing = useEffectEvent(() => open);
  const active = open || marks;
  useEffect(() => {
    if (!active || editor.isDestroyed) return;
    // Paragraphs never change in place, so a new one still needs a check.
    const seen = new WeakSet<PMNode>();
    let before: Language[] | undefined,
      running: AbortController | undefined,
      moves = new Mapping(),
      changed = false,
      again = false,
      soon = 0;
    /** Checks the whole scene, or only the paragraphs that changed. */
    async function check(whole: boolean) {
      if (editor.isDestroyed) return;
      if (!whole && (running || !before)) {
        again = true;
        return;
      }
      const { doc } = editor.state;
      const blocks = textBlocks(doc).filter((b) => whole || !seen.has(b.node));
      if (!whole && !blocks.length) return;
      running?.abort();
      const mine = (running = new AbortController()),
        since = (moves = new Mapping());
      const { text, place } = readText(blocks);
      try {
        const result: {
          languages: Language[];
          findings: Finding[];
          foreign: boolean;
        } = text.trim()
          ? await api(
              "proof",
              "POST",
              {
                text: text.slice(0, 200_000),
                ignore: vocabulary.split("\n"),
                languages: chosen ? chosen.split(",") : [],
                before: whole ? [] : before,
              },
              mine.signal,
            )
          : { languages: [], findings: [], foreign: false };
        if (mine.signal.aborted || editor.isDestroyed) return;
        for (const { node } of blocks) seen.add(node);
        // Someone may have typed meanwhile, so follow the words to their place.
        const found = result.findings
          .map((x) => ({
            ...x,
            from: since.map(place(x.at), 1),
            to: since.map(place(x.at) + x.word.length, -1),
          }))
          .filter((x) => stands(editor.state.doc, x));
        if (whole) {
          before = result.languages;
          checked.current = doc;
          fail(false);
          shorten(text.length > 200_000);
          setCheckedIn(result.languages);
          publish(found, { foreign: result.foreign });
        } else
          publish(
            found,
            {},
            blocks.map(({ node, pos }) => ({
              from: since.map(pos, -1),
              to: since.map(pos + node.content.size, 1),
            })),
          );
      } catch {
        // A later check of the whole scene reports a lasting problem.
        if (!mine.signal.aborted && whole) fail(true);
      } finally {
        if (running === mine) running = undefined;
        if (again && !running) {
          again = false;
          changed = true;
          later();
        }
      }
    }
    let idle = window.setTimeout(
      () => check(true),
      reviewing() && !checked.current ? 0 : 300,
    );
    /** Checks changed paragraphs in a moment, unless a word is being typed. */
    function later() {
      if (!changed || editor.isDestroyed) return;
      const typing = proofKey.getState(editor.state)?.typing;
      if (typing && typing.to > typing.from) return;
      changed = false;
      soon ||= window.setTimeout(() => {
        soon = 0;
        void check(false);
      }, 120);
    }
    const follow = ({
      transaction,
      appendedTransactions = [],
    }: {
      transaction: Transaction;
      appendedTransactions?: Transaction[];
    }) => {
      for (const tr of [transaction, ...appendedTransactions]) {
        if (!tr.docChanged) continue;
        moves.appendMapping(tr.mapping);
        changed = true;
        clearTimeout(idle);
        idle = window.setTimeout(() => check(true), reviewing() ? 500 : 1700);
      }
      later();
    };
    editor.on("transaction", follow);
    return () => {
      editor.off("transaction", follow);
      clearTimeout(idle);
      clearTimeout(soon);
      running?.abort();
    };
  }, [active, editor, vocabulary, chosen, attempt]);

  const fixes = useFixes(
    asked ?? (open ? issue : undefined),
    open && !asked ? issues[current + 1] : undefined,
  );
  const ready = !!fixes;
  useEffect(() => {
    if (!refocus.current) return;
    const button = card.current?.querySelector<HTMLElement>(
      ".proof-fixes button, .proof-actions button",
    );
    // Keep focus in the card while suggestions load or nothing is left.
    if (issue && !ready) return card.current?.focus({ preventScroll: true });
    refocus.current = false;
    (button ?? card.current)?.focus({ preventScroll: true });
  }, [issue?.from, issue?.word, ready, issue]);

  const toggle = useEffectEvent((e: KeyboardEvent) => {
    if (
      e.key !== "F7" ||
      e.ctrlKey ||
      e.altKey ||
      e.metaKey ||
      e.shiftKey ||
      document.querySelector("dialog[open]")
    )
      return;
    e.preventDefault();
    if (open) close();
    else proofread(true);
  });
  useEffect(() => {
    if (second) return;
    const key = (e: KeyboardEvent) => toggle(e);
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [second]);

  if (editor.isDestroyed) return null;
  const same = issue ? issues.filter((x) => keyOf(x) === keyOf(issue)) : [];
  const many = !!issue && issue.kind !== "grammar" && same.length > 1;
  const settled = !!checked.current?.eq(editor.state.doc);

  function close() {
    proofread(false);
    // Continue writing where the review stopped.
    if (issue) editor.chain().focus().setTextSelection(issue.to).run();
    else editor.commands.focus();
  }
  function step(by: number) {
    all(false);
    send(editor, { current: (current + by + issues.length) % issues.length });
    reveal(editor);
  }
  /** Leaves out findings that were just dealt with. */
  function drop(key: string) {
    const keep = (x: Issue) => keyOf(x) !== key;
    send(editor, {
      issues: issues.filter(keep),
      current: issues.slice(0, current).filter(keep).length,
      menu: null,
    });
    if (!open) return;
    refocus.current = !asked;
    all(false);
    reveal(editor);
  }
  function fix(issue: Issue, text: string, places = [issue]) {
    if (!editor.isEditable) return;
    const curly = editor.state.doc.textContent.includes("’");
    const tr = editor.state.tr;
    for (const x of places.toReversed()) {
      const word =
        x.kind === "grammar" ? text : matchCase(text, issue.word, x.word);
      tr.insertText(curly ? word.replace(/'/g, "’") : word, x.from, x.to);
    }
    if (asked)
      tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map(issue.to)));
    else refocus.current = true;
    editor.view.dispatch(tr);
    all(false);
    if (open) reveal(editor);
  }
  function remember(set: Set<string>) {
    ignored.current = set;
    localStorage.setItem(ignoredKey, JSON.stringify([...set]));
  }
  function ignore(issue: Issue) {
    const key = keyOf(issue);
    remember(new Set([...readIgnored(), key]));
    hide((old) => [...new Set([...old, key])]);
    drop(key);
  }
  function accept(issue: Issue, where: "project" | "general") {
    drop(keyOf(issue));
    void s.addWord(issue.word, where).catch(() => {});
  }
  function leaveMenu(back = true) {
    send(editor, { menu: null });
    if (back) editor.view.focus();
  }
  const corrections = asked && (
    <>
      {fixes?.map((x) => (
        <button
          key={x}
          role="menuitem"
          className="proof-fix"
          onClick={() => {
            fix(asked, x);
            editor.view.focus();
          }}
        >
          {x.replace(/\s+/g, " ")}
        </button>
      ))}
      {!fixes?.length && (
        <small>{fixes ? "No suggestions" : "Looking for suggestions…"}</small>
      )}
    </>
  );
  const ignoreWord = asked && (
    <button
      role="menuitem"
      onClick={() => {
        ignore(asked);
        leaveMenu();
      }}
    >
      Ignore
    </button>
  );
  const addWord =
    asked &&
    asked.kind !== "grammar" &&
    (["project", "general"] as const).map((where) => (
      <button
        key={where}
        role="menuitem"
        onClick={() => {
          accept(asked, where);
          leaveMenu();
        }}
      >
        Add to {where} dictionary
      </button>
    ));
  const menu = asked && (
    <div className="menu proof-menu">
      <MenuPanel
        key={asked.from}
        label={"Corrections for “" + asked.word + "”"}
        anchor={() => {
          const from = editor.view.coordsAtPos(asked.from, 1),
            to = editor.view.coordsAtPos(asked.to, -1);
          return { ...from, right: to.right, bottom: to.bottom };
        }}
        start
        waiting={!ready && asked.kind !== "name"}
        quiet={state.menu!.touch}
        close={leaveMenu}
      >
        <small>{asked.hint}</small>
        {/* A name belongs in a dictionary more often than it is misspelled. */}
        {asked.kind === "name" ? (
          <>
            {addWord}
            <hr />
            {corrections}
            <hr />
            {ignoreWord}
          </>
        ) : (
          <>
            {corrections}
            <hr />
            {ignoreWord}
            {addWord}
          </>
        )}
        {!open && !second && (
          <button
            role="menuitem"
            onClick={() => {
              leaveMenu(false);
              proofread(true);
            }}
          >
            Review this scene
          </button>
        )}
      </MenuPanel>
    </div>
  );
  if (!open) return menu;
  return (
    <div className="proof-dock">
      {menu}
      <section
        ref={card}
        className="proof-card"
        aria-label="Proofreading"
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          close();
        }}
      >
        <div className="proof-head">
          {issue ? (
            <p className={"proof-about proof-is-" + issue.kind}>
              <small>
                {kinds[issue.kind]}
                {(checkedIn.length > 1 || issue.lang !== "en") &&
                  " · " + languageName(issue.lang).split(" ")[0]}
              </small>
              <strong>{issue.word.replace(/\s+/g, " ")}</strong>
              <span>{issue.hint}</span>
            </p>
          ) : (
            <p className="proof-about" role="status">
              {failed ? (
                "Proofreading isn’t available right now."
              ) : settled ? (
                <>
                  <Check />
                  {hidden.length
                    ? "Nothing else to review in this scene."
                    : "No spelling or grammar findings in this scene."}
                  {!!checkedIn.length && (
                    <span>
                      Checked in {namesOf(checkedIn)}.
                      {state.foreign &&
                        " Some text is in a language that can’t be checked."}
                    </span>
                  )}
                </>
              ) : (
                "Checking this scene…"
              )}
            </p>
          )}
          {!!issue && (
            <>
              <output aria-live="polite">
                {current + 1} of {issues.length}
              </output>
              <button
                className="icon"
                title="Previous finding"
                aria-label="Previous finding"
                disabled={issues.length < 2}
                onClick={() => step(-1)}
              >
                <ChevronUp />
              </button>
              <button
                className="icon"
                title="Next finding"
                aria-label="Next finding"
                disabled={issues.length < 2}
                onClick={() => step(1)}
              >
                <ChevronDown />
              </button>
            </>
          )}
          <button
            className="icon"
            title="Close proofreading"
            aria-label="Close proofreading"
            onClick={close}
          >
            <X />
          </button>
        </div>
        {issue ? (
          <>
            <div className="proof-fixes" aria-label="Corrections" role="group">
              {fixes?.map((x, i) => (
                <button
                  key={x}
                  className={i ? "" : "primary"}
                  onClick={() =>
                    fix(issue, x, many && everywhere ? same : [issue])
                  }
                >
                  {x.replace(/\s+/g, " ")}
                </button>
              ))}
              {!fixes?.length && (
                <small>
                  {fixes ? "No suggestions" : "Looking for suggestions…"}
                </small>
              )}
              {many && !!fixes?.length && (
                <label>
                  <input
                    type="checkbox"
                    checked={everywhere}
                    onChange={(e) => all(e.target.checked)}
                  />
                  Change all {same.length}
                </label>
              )}
            </div>
            <div className="proof-actions">
              <button
                title="Don’t mention this again in this project on this device"
                onClick={() => ignore(issue)}
              >
                Ignore
              </button>
              {issue.kind !== "grammar" && (
                <span role="group" aria-label="Add to dictionary">
                  <small>Add to dictionary</small>
                  <button
                    aria-label="Add to project dictionary"
                    title="Accept this word in this project, for everyone who writes in it"
                    onClick={() => accept(issue, "project")}
                  >
                    Project
                  </button>
                  <button
                    aria-label="Add to general dictionary"
                    title="Accept this word in all your projects"
                    onClick={() => accept(issue, "general")}
                  >
                    General
                  </button>
                </span>
              )}
              <div className="grow" />
              <button
                className="quiet"
                onClick={() => s.open("Languages and dictionaries")}
              >
                Options…
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="proof-fixes">
              {failed ? (
                <button
                  className="primary"
                  onClick={() => {
                    fail(false);
                    retry(attempt + 1);
                  }}
                >
                  Try again
                </button>
              ) : (
                next && (
                  <button className="primary" onClick={next}>
                    Next scene
                  </button>
                )
              )}
              {!!hidden.length && (
                <button
                  onClick={() => {
                    remember(
                      new Set(
                        [...ignored.current].filter((k) => !hidden.includes(k)),
                      ),
                    );
                    hide([]);
                    // This button goes away, so keep the keyboard in the card.
                    refocus.current = true;
                    card.current?.focus({ preventScroll: true });
                    retry(attempt + 1);
                  }}
                >
                  Review {hidden.length} ignored
                </button>
              )}
              {cut && (
                <small>
                  Only the first 200,000 characters of a scene are checked.
                </small>
              )}
              <div className="grow" />
              <button
                className="quiet"
                onClick={() => s.open("Languages and dictionaries")}
              >
                Options…
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function WordList({
  title,
  hint,
  words,
  disabled,
  change,
}: {
  title: string;
  hint: string;
  words: string[];
  disabled?: boolean;
  change: (add: string[], remove: string[]) => unknown;
}) {
  const [text, write] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const has = (w: string) => words.some((x) => wordKey(x) === wordKey(w));
  function add() {
    const list = readWords(text);
    const fresh = list.filter((w) => !has(w));
    if (!list.length) return;
    if (fresh.length) void change(fresh, []);
    else
      notify(
        list.length === 1
          ? "“" + list[0] + "” is already in this dictionary."
          : "Those words are already in this dictionary.",
      );
    write("");
  }
  function rename(from: string, input: HTMLInputElement) {
    const to = readWords(input.value);
    if (!to.length || (to.length === 1 && to[0] === from)) {
      input.value = from;
      return;
    }
    void change(to, [from]);
  }
  return (
    <Group
      title={title}
      hint={hint}
      action={
        <small>
          {words.length} {words.length === 1 ? "word" : "words"}
        </small>
      }
    >
      {!disabled && (
        <form
          className="word-add"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <input
            ref={field}
            aria-label={"Add words to the " + title.toLowerCase()}
            placeholder="Add a word, or paste several"
            maxLength={20000}
            spellCheck={false}
            value={text}
            onChange={(e) => write(e.target.value)}
          />
          <button disabled={!readWords(text).length}>
            <Plus />
            Add
          </button>
        </form>
      )}
      {!!words.length && (
        <ul className="word-list" aria-label={title}>
          {words.map((w) => (
            <li key={w}>
              <input
                aria-label={"Edit " + w}
                defaultValue={w}
                size={Math.max(3, w.length)}
                maxLength={60}
                spellCheck={false}
                disabled={disabled}
                onBlur={(e) => rename(w, e.target)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Escape") e.currentTarget.value = w;
                  if (e.key === "Enter" || e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    e.currentTarget.blur();
                  }
                }}
              />
              {!disabled && (
                <button
                  className="icon"
                  title={"Remove " + w}
                  aria-label={"Remove " + w}
                  onClick={() => {
                    field.current?.focus();
                    void change([], [w]);
                  }}
                >
                  <X />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Group>
  );
}

/** Which languages a project is checked in. */
function Languages({ s }: { s: Studio }) {
  const chosen = readLanguages(s.p.proofLanguages);
  function choose(list: Language[]) {
    s.update((copy) => {
      if (list.length) copy.proofLanguages = readLanguages(list);
      else delete copy.proofLanguages;
    });
  }
  return (
    <Group
      title="Languages"
      hint="Automatic recognises the languages of each scene. Choose them yourself if it guesses wrong. Saved with this project."
    >
      <div className="chips" role="group" aria-label="Proofreading languages">
        {[{ code: "", name: "Automatic" } as const, ...languages].map(
          ({ code, name }) => (
            <button
              key={code}
              disabled={s.user.role === "viewer"}
              aria-pressed={code ? chosen.includes(code) : !chosen.length}
              onClick={() =>
                choose(
                  !code
                    ? []
                    : chosen.includes(code)
                      ? chosen.filter((x) => x !== code)
                      : [...chosen, code],
                )
              }
            >
              {name}
            </button>
          ),
        )}
      </div>
    </Group>
  );
}

/** Languages, and words that proofreading accepts here or everywhere. */
export function Dictionaries({ s }: { s: Studio }) {
  const viewer = s.user.role === "viewer";
  return (
    <div className="stack dictionaries">
      <Languages s={s} />
      <WordList
        title="Project dictionary"
        hint={
          "Words accepted in “" +
          (s.p.title || "Untitled project") +
          "”, shared with everyone who writes in it. Codex names and aliases are accepted already."
        }
        words={s.p.dictionary ?? []}
        disabled={viewer}
        change={(add, remove) => {
          const change = (x: Studio["p"]) => {
            x.dictionary = changeWords(x.dictionary ?? [], { add, remove });
          };
          if (add.length) s.update(change);
          else s.undoable("Removed “" + remove[0] + "”", change);
        }}
      />
      <WordList
        title="General dictionary"
        hint="Words accepted in all your projects."
        words={s.dictionary}
        change={(add, remove) =>
          s
            .saveWords({ add, remove })
            .then(() => {
              if (!add.length)
                notify("Removed “" + remove[0] + "”", {
                  undo: () => void s.saveWords({ add: remove }).catch(() => {}),
                });
            })
            .catch(() => {})
        }
      />
    </div>
  );
}

/** Proofreading choices in Settings. */
export function ProofSettings({ s }: { s: Studio }) {
  const [on, set] = useState(marksFindings);
  return (
    <div className="settings-groups" data-setting="dictionary">
      {s.user.role !== "viewer" && (
        <Group
          title="Proofreading"
          hint="Checks spelling and common slips. Right-click a marked word to correct it, or press F7 to review the whole scene."
        >
          <label>
            <input
              type="checkbox"
              checked={on}
              onChange={(e) => {
                set(e.target.checked);
                localStorage.setItem("proof", e.target.checked ? "on" : "off");
              }}
            />
            Mark mistakes while I write
          </label>
        </Group>
      )}
      <Dictionaries s={s} />
    </div>
  );
}

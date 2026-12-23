import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { SpellCheck } from "lucide-react";
import { ProofCard } from "./ProofCard";
import { matchCase, useFixes } from "./proofFixes";
import {
  keyOf,
  marksFindings,
  proofKey,
  proofPlugin,
  reveal,
  send,
  shown,
  useProof,
  type Issue,
} from "./proofMarks";
import { ProofMenu } from "./ProofMenu";
import { proofLanguage } from "../shared/languages";
import { plural, t } from "./i18n";
import type { Studio } from "./store";
import { replaceSpot } from "./textPlaces";
import { useCheck } from "./useCheck";
import { wordAt } from "./wordAt";

// Proofreading marks findings in the scene once the cursor leaves them. A menu
// on each mark corrects it, and a card above the footer steps through them all.

export function ProofreadButton({ s, editor }: { s: Studio; editor: Editor }) {
  const state = useProof(editor);
  const n = state.marks || state.open ? shown(state).length : 0;
  const found = plural(n, { one: "{n} finding", other: "{n} findings" });
  return (
    <button
      className="proof-open"
      title={t("Proofread (F7)") + (n ? " · " + found : "")}
      aria-label={t("Proofread") + (n ? ", " + found : "")}
      aria-pressed={s.proofing}
      onClick={() => s.proofread(!s.proofing)}
    >
      <SpellCheck />
      {!!n && <span className="proof-count">{n > 99 ? "99+" : n}</span>}
    </button>
  );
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
  const [everywhere, all] = useState(false);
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

  const check = useCheck(editor, {
    open,
    marks,
    vocabulary,
    chosen,
    main: proofLanguage(s.p.language),
  });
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
      replaceSpot(tr, x, curly ? word.replace(/'/g, "’") : word);
    }
    if (asked)
      tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map(issue.to)));
    else refocus.current = true;
    editor.view.dispatch(tr);
    all(false);
    if (open) reveal(editor);
  }
  function ignore(issue: Issue) {
    const key = keyOf(issue);
    check.ignore(key);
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
  // The thesaurus is English, and has no misspelled words and few names.
  const word =
    asked?.kind === "grammar" &&
    !asked.inner &&
    (!s.p.language || /^en\b/i.test(s.p.language))
      ? wordAt(editor.state, state.menu!.pos)
      : undefined;
  const menu = asked && (
    <ProofMenu
      editor={editor}
      issue={asked}
      fixes={fixes}
      touch={state.menu!.touch}
      word={word}
      fix={fix}
      ignore={ignore}
      accept={accept}
      leaveMenu={leaveMenu}
      review={open || second ? undefined : () => proofread(true)}
    />
  );
  if (!open) return menu;
  return (
    <div className="proof-dock">
      {menu}
      <ProofCard
        ref={card}
        issues={issues}
        current={current}
        fixes={fixes}
        everywhere={everywhere}
        all={all}
        check={check}
        foreign={state.foreign}
        step={step}
        fix={fix}
        ignore={ignore}
        accept={accept}
        unhide={() => {
          check.unhide();
          // Its button goes away, so keep the keyboard in the card.
          refocus.current = true;
          card.current?.focus({ preventScroll: true });
        }}
        next={next}
        options={() => s.open("Languages and dictionaries")}
        close={close}
      />
    </div>
  );
}

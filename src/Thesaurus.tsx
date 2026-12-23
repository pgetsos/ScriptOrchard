import "./thesaurus.css";
import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { Search, X } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import type { Meaning, Relation } from "../server/thesaurus";
import { useCardPlace } from "./cardPlace";
import { composing } from "./keys";
import { api } from "./store";
import { replaceWords } from "./textPlaces";
import { movesOf } from "./changedText";
import { notify } from "./ui";
import { likeWritten, type WordAt } from "./wordAt";
import { plural, t } from "./i18n";

// i18n
const names: Record<Relation, string> = {
  synonyms: "Same meaning",
  similar: "Similar",
  opposite: "Opposite",
  broader: "More general",
  narrower: "More exact",
};
const few = 14;

// The word that is looked up is marked, and its place followed while the text
// around it changes.
const key = new PluginKey<DecorationSet>("lookedUp");
const lookedUp = () =>
  new Plugin<DecorationSet>({
    key,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, set) {
        const word = tr.getMeta(key) as WordAt | null | undefined;
        if (word === undefined)
          return tr.docChanged ? set.map(movesOf(tr), tr.doc) : set;
        return word && word.to > word.from
          ? DecorationSet.create(tr.doc, [
              Decoration.inline(word.from, word.to, { class: "looked-up" }),
            ])
          : DecorationSet.empty;
      },
    },
    props: { decorations: (state) => key.getState(state) },
  });
function mark(editor: Editor, word: WordAt | null) {
  if (editor.isDestroyed) return;
  if (!key.getState(editor.state)) editor.registerPlugin(lookedUp());
  editor.view.dispatch(
    editor.state.tr.setMeta(key, word).setMeta("addToHistory", false),
  );
}

type Found = { word: string; meanings?: Meaning[]; problem?: string };

/** Synonyms of a word in the text, by meaning. Choosing one replaces it. */
export function Thesaurus({
  editor,
  word,
  foreign,
  close,
}: {
  editor: Editor;
  /** Where the word stands. Without text, the place for a new one. */
  word: WordAt;
  /** The text is not in English. */
  foreign: boolean;
  close: () => void;
}) {
  const card = useRef<HTMLElement>(null),
    list = useRef<HTMLDivElement>(null),
    box = useRef<HTMLInputElement>(null);
  const [typed, type] = useState(word.text),
    [asked, ask] = useState(word.text),
    [found, show] = useState<Found>();
  const [licence, showLicence] = useState("");
  const ready = found?.word === asked;
  const meanings = ready ? found.meanings : undefined;

  useLayoutEffect(() => {
    card.current?.showPopover?.();
    // The words take a moment. Escape has to work, and letters must not land
    // in the text until then.
    card.current?.focus({ preventScroll: true });
    mark(editor, word);
    return () => mark(editor, null);
  }, [editor, word]);
  useEffect(() => {
    if (!asked) return void box.current?.focus();
    const ctl = new AbortController();
    api<{ meanings: Meaning[] }>(
      "thesaurus",
      "POST",
      { word: asked },
      ctl.signal,
    ).then(
      ({ meanings }) => show({ word: asked, meanings }),
      (e: Error) => {
        if (ctl.signal.aborted) return;
        show({
          word: asked,
          problem:
            e instanceof TypeError
              ? t("The thesaurus is on the server, which can’t be reached now.")
              : t(e),
        });
      },
    );
    return () => ctl.abort();
  }, [asked]);
  // The first word can be taken with Enter, and the arrows go on from it. At
  // once: after an Escape, this must not take the focus back from the text.
  useLayoutEffect(() => {
    if (!ready) return;
    const first = list.current?.querySelector<HTMLElement>("button");
    (first ?? box.current)?.focus({ preventScroll: true });
  }, [ready, found]);

  /** Where the word is now, or undefined if it was deleted. */
  function here() {
    if (!word.text) return editor.state.selection;
    return key.getState(editor.state)?.find()[0];
  }
  useCardPlace(
    card,
    () =>
      editor.isDestroyed
        ? undefined
        : editor.view.coordsAtPos(here()?.from ?? editor.state.selection.from),
    leave,
  );
  function leave() {
    close();
    editor.view.focus();
  }
  function choose(choice: string) {
    const at = here(),
      now = at && editor.state.doc.textBetween(at.from, at.to, "", "\ufffc");
    if (!at || (word.text && now !== word.text)) {
      notify(t("The word was changed meanwhile, so it stays as it is."));
      return leave();
    }
    const { tr } = editor.state;
    const text = likeWritten(word.text, choice);
    closeHistory(tr);
    replaceWords(tr, at.from, at.to, text);
    tr.setSelection(TextSelection.create(tr.doc, at.from + text.length));
    editor.view.dispatch(tr.scrollIntoView());
    leave();
  }
  /** Arrows go through the words, up and down by the lines on the screen. */
  function move(e: KeyboardEvent<HTMLElement>) {
    if (composing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>("button")];
    const now = document.activeElement as HTMLElement,
      i = all.indexOf(now);
    if (i < 0) return;
    let next: HTMLElement | undefined;
    const turn = getComputedStyle(now).direction === "rtl" ? -1 : 1;
    if (e.key === "ArrowRight") next = all[i + turn];
    else if (e.key === "ArrowLeft") next = all[i - turn];
    else if (e.key === "Home") next = all[0];
    else if (e.key === "End") next = all.at(-1);
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const down = e.key === "ArrowDown",
        from = now.getBoundingClientRect();
      const others = (down ? all.slice(i + 1) : all.slice(0, i).reverse())
        .map((el) => ({ el, box: el.getBoundingClientRect() }))
        .filter(({ box }) =>
          down ? box.top >= from.bottom : box.bottom <= from.top,
        );
      const line = others.filter(
        ({ box }) => Math.abs(box.top - others[0].box.top) < 4,
      );
      line.sort(
        (a, b) =>
          Math.abs(a.box.left - from.left) - Math.abs(b.box.left - from.left),
      );
      next = line[0]?.el;
      if (!next && !down) next = box.current ?? undefined;
    } else return;
    e.preventDefault();
    next?.focus();
    next?.scrollIntoView({ block: "nearest" });
  }
  const count = meanings?.length ?? 0;
  const status = !asked
    ? ""
    : !ready
      ? t("Looking up…")
      : (found.problem ??
        (count
          ? plural(count, { one: "{n} meaning", other: "{n} meanings" })
          : t("No English synonyms for “{word}”.", { word: asked })));
  return (
    <section
      ref={card}
      className="footnote-card thesaurus"
      role="dialog"
      aria-label={
        word.text
          ? t("Synonyms for “{word}”", { word: word.text })
          : t("Thesaurus")
      }
      popover="manual"
      tabIndex={-1}
    >
      <form
        className="thesaurus-head"
        onSubmit={(e) => {
          e.preventDefault();
          const next = typed.trim();
          if (next === asked && ready)
            list.current?.querySelector<HTMLElement>("button")?.focus();
          else if (next) ask(next);
        }}
      >
        <input
          ref={box}
          aria-label={t("Look up an English word")}
          value={typed}
          maxLength={80}
          autoCapitalize="off"
          autoComplete="off"
          onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "ArrowDown" || composing(e)) return;
            e.preventDefault();
            list.current?.querySelector<HTMLElement>("button")?.focus();
          }}
        />
        <button className="icon" title={t("Look up")} aria-label={t("Look up")}>
          <Search />
        </button>
        <button
          type="button"
          className="icon"
          title={t("Close thesaurus")}
          aria-label={t("Close thesaurus")}
          onClick={leave}
        >
          <X />
        </button>
      </form>
      {foreign && (
        <p className="thesaurus-note">
          {t(
            "The thesaurus is English only, and this project is in another language.",
          )}
        </p>
      )}
      <p
        role="status"
        className={count ? "sr-only" : "thesaurus-note"}
        data-problem={!!(ready && found.problem) || undefined}
      >
        {status}
      </p>
      {/* The arrow keys are extra. Every word is a button of its own. */}
      {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div ref={list} className="thesaurus-list" onKeyDown={move}>
        {meanings?.map((x, i) => (
          <Sense key={asked + i} meaning={x} choose={choose} />
        ))}
      </div>
      <details
        className="thesaurus-about"
        onToggle={(e) => {
          if (!e.currentTarget.open || licence) return;
          api<{ licence: string }>("thesaurus/licence").then(
            (x) => showLicence(x.licence),
            () => showLicence(t("The licence can’t be loaded now.")),
          );
        }}
      >
        <summary>
          {t("English only · from WordNet, Princeton University")}
        </summary>
        <pre>{licence}</pre>
      </details>
    </section>
  );
}

function Sense({
  meaning: { kind, about, base, lists },
  choose,
}: {
  meaning: Meaning;
  choose: (word: string) => void;
}) {
  return (
    <section>
      <h3>
        {base && <b lang="en">{base} </b>}
        <i>{t(kind)}</i> <span lang="en">{about}</span>
      </h3>
      {lists.map(({ relation, words }) => (
        <Words
          key={relation}
          name={names[relation]}
          words={words}
          choose={choose}
        />
      ))}
    </section>
  );
}
function Words({
  name,
  words,
  choose,
}: {
  name: string;
  words: string[];
  choose: (word: string) => void;
}) {
  const [all, showAll] = useState(false);
  const more = words.length - few;
  const shown = all || more < 4 ? words : words.slice(0, few);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (all) first.current?.focus();
  }, [all]);
  return (
    <div className="thesaurus-words" role="group" aria-label={t(name)}>
      <small aria-hidden="true">{t(name)}</small>
      <div className="chips">
        {shown.map((x, i) => (
          <button
            key={x}
            lang="en"
            type="button"
            ref={i === few ? first : undefined}
            onClick={() => choose(x)}
          >
            {x}
          </button>
        ))}
        {shown.length < words.length && (
          <button
            type="button"
            className="thesaurus-more"
            onClick={() => showAll(true)}
          >
            {t("{n} more", { n: more })}
          </button>
        )}
      </div>
    </div>
  );
}

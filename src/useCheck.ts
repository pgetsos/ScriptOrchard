import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { Mapping } from "@tiptap/pm/transform";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { Finding } from "../server/proof";
import type { Language } from "../shared/languages";
import {
  keyOf,
  none,
  proofKey,
  readText,
  reveal,
  send,
  stands,
  textBlocks,
  type Issue,
  type ProofState,
  type Range,
} from "./proofMarks";
import { api, book } from "./store";
import { t } from "./i18n";

const ignoredKey = "proof-ignored:" + book;
/** What the writer chose to leave as it is, in this project and browser. */
function readIgnored(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(ignoredKey) || "[]"));
  } catch {
    return new Set();
  }
}

/** Checks the scene in an editor, and again what changes in it. */
export function useCheck(
  editor: Editor,
  {
    open,
    marks,
    vocabulary,
    chosen,
    main,
  }: {
    open: boolean;
    marks: boolean;
    /** Words to accept, one on each line. */
    vocabulary: string;
    /** The languages to check, with commas, or "" to recognise them. */
    chosen: string;
    /** The language of the project, which counts whatever is recognised. */
    main: Language | undefined;
  },
) {
  const [failed, fail] = useState(""),
    [attempt, retry] = useState(0),
    [hidden, hide] = useState<string[]>([]),
    [cut, shorten] = useState(false),
    [checkedIn, setCheckedIn] = useState<Language[]>([]);
  const ignored = useRef(readIgnored());
  const checked = useRef<PMNode>(undefined);

  /** Shows new findings, for the whole scene or for some of its paragraphs. */
  const publish = useEffectEvent(
    (found: Issue[], meta: Partial<ProofState>, within?: Range[]) => {
      const old = proofKey.getState(editor.state) ?? none;
      const here = old.issues[old.current]?.from ?? 0;
      ignored.current = readIgnored();
      const kept = old.issues.filter((x) =>
        within?.every(
          (r) => !r.inner !== !x.inner || x.to <= r.from || x.from >= r.to,
        ),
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
                before: whole ? (main ? [main] : []) : before,
              },
              mine.signal,
            )
          : { languages: [], findings: [], foreign: false };
        if (mine.signal.aborted || editor.isDestroyed) return;
        for (const { node } of blocks) seen.add(node);
        // Someone may have typed meanwhile, so follow the words to their place.
        const found = result.findings
          .map((x) => {
            const spot = place(x.at, x.word.length);
            return {
              ...x,
              ...spot,
              hint:
                (spot.inner ? t("In a footnote.") + " " : "") +
                t(x.about ?? x.hint),
              from: since.map(spot.from, 1),
              to: since.map(spot.to, -1),
            };
          })
          .filter((x) => stands(editor.state.doc, x));
        if (whole) {
          before = result.languages;
          checked.current = doc;
          fail("");
          shorten(text.length > 200_000);
          setCheckedIn(result.languages);
          publish(found, { foreign: result.foreign });
        } else
          publish(
            found,
            {},
            blocks.map(({ node, pos, inner }) => ({
              inner,
              from: since.map(pos, -1),
              to: since.map(pos + (inner ? 1 : node.content.size), 1),
            })),
          );
      } catch (e: any) {
        // A later check of the whole scene reports a lasting problem.
        if (!mine.signal.aborted && whole)
          fail(
            e instanceof TypeError
              ? t("Proofreading isn’t available without a connection.")
              : t(e),
          );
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
  }, [active, editor, vocabulary, chosen, main, attempt]);

  function remember(set: Set<string>) {
    ignored.current = set;
    localStorage.setItem(ignoredKey, JSON.stringify([...set]));
  }
  return {
    /** Why the scene could not be checked, or "". */
    failed,
    /** Only the beginning of a very long scene was checked. */
    cut,
    checkedIn,
    /** Findings left out because the writer ignored them. */
    hidden,
    settled: () => !!checked.current?.eq(editor.state.doc),
    recheck() {
      fail("");
      retry(attempt + 1);
    },
    ignore(key: string) {
      remember(new Set([...readIgnored(), key]));
      hide((old) => [...new Set([...old, key])]);
    },
    /** Shows the ignored findings of this scene again. */
    unhide() {
      remember(
        new Set([...ignored.current].filter((k) => !hidden.includes(k))),
      );
      hide([]);
      retry(attempt + 1);
    },
  };
}

import "./writing-tools.css";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { Entry, Project } from "../shared/model";
import type { Studio } from "./store";
import {
  corpus,
  kinds,
  rename,
  renameFilter,
  renameOptions,
  replaceAll,
  search,
  validate,
  type Corpus,
  type Field,
  type FindOptions,
  type Kind,
  type Match,
  type Target,
} from "./find";

type Result = {
  matches: Match[];
  total: number;
  error: string;
  pending: boolean;
  list: Corpus[];
};
const empty: Result = {
  matches: [],
  total: 0,
  error: "",
  pending: false,
  list: [],
};
const plural = (n: number, one: string, many = one + "es") =>
  n.toLocaleString() + " " + (n === 1 ? one : many);

/**
 * Search a project. Plain queries run immediately; regular expressions run in
 * a worker with a time limit so a runaway pattern cannot freeze the page.
 */
function useSearch(
  p: Project,
  query: string,
  o: FindOptions,
  filter: (f: Field) => boolean,
) {
  const list = useMemo(() => corpus(p, filter), [p, filter]);
  const [result, setResult] = useState<Result>(empty);
  useEffect(() => {
    if (!query) return setResult(empty);
    const invalid = validate(query, o);
    if (invalid) return setResult({ ...empty, error: invalid });
    if (!o.regex) {
      setResult({ ...search(list, query, o), error: "", pending: false, list });
      return;
    }
    setResult((r) => ({ ...r, pending: true }));
    const worker = new Worker(new URL("./find.worker.ts", import.meta.url), {
      type: "module",
    });
    const timer = setTimeout(() => {
      worker.terminate();
      setResult({
        ...empty,
        error: "Search timed out. Use a simpler pattern.",
      });
    }, 1500);
    worker.onmessage = (e) => {
      clearTimeout(timer);
      worker.terminate();
      setResult({ ...e.data, pending: false, list });
    };
    worker.postMessage({ list, query, options: o });
    return () => {
      clearTimeout(timer);
      worker.terminate();
    };
  }, [list, query, o]);
  return result;
}

/** Open the place a match belongs to. */
export function openTarget(s: Studio, t: Target) {
  if (t.type === "scene") s.go(t.id);
  else if (t.type === "chapter") s.open("Chapter", t.id);
  else if (t.type === "act") s.open("Act", t.id);
  else if (t.type === "project") s.open("Project");
  else if (t.type === "entry") s.open("Codex entry", t.id);
  else if (t.type === "snippet") s.open("Snippet", t.id);
  else if (t.type === "line") s.showLine(t.id);
  else if (t.type === "event") s.jump("World", "Timeline");
  else if (t.type === "map") s.jump("World", "Maps");
  else if (t.type === "promise") {
    s.setBoard({ ...s.board, view: "Threads" });
    s.jump("Board");
  }
}

const shownLimit = 300;
/** Matches with context and a checkbox each. Unchecked matches stay as they are. */
function MatchList({
  s,
  matches,
  total,
  excluded,
  exclude,
  replacement,
  showReplacement,
}: {
  s: Studio;
  matches: Match[];
  total: number;
  excluded: Set<string>;
  exclude: (next: Set<string>) => void;
  replacement: string;
  showReplacement: boolean;
}) {
  const shown = matches.slice(0, shownLimit);
  const allOn = shown.every((m) => !excluded.has(m.id));
  return (
    <>
      {shown.length > 1 && (
        <label>
          <input
            type="checkbox"
            checked={allOn}
            onChange={() =>
              exclude(allOn ? new Set(shown.map((m) => m.id)) : new Set())
            }
          />
          Select all shown matches
        </label>
      )}
      <div className="find-results" role="list" aria-label="Matches">
        {shown.map((m, i) => (
          <div className="find-hit" role="listitem" key={m.id}>
            <input
              type="checkbox"
              aria-label={"Include match " + (i + 1) + " in " + m.label}
              checked={!excluded.has(m.id)}
              onChange={(e) => {
                const next = new Set(excluded);
                if (e.target.checked) next.delete(m.id);
                else next.add(m.id);
                exclude(next);
              }}
            />
            <p>
              {m.before && "…" + m.before}
              {showReplacement ? (
                <>
                  <del>{m.text}</del>
                  <ins>{replacement}</ins>
                </>
              ) : (
                <mark>{m.text}</mark>
              )}
              {m.after && m.after + "…"}
            </p>
            <button type="button" onClick={() => openTarget(s, m.target)}>
              {m.kind} · {m.label}
            </button>
          </div>
        ))}
      </div>
      {total > shown.length && (
        <small>
          Showing the first {shown.length.toLocaleString()} of{" "}
          {plural(total, "match")}. Replace all includes every match.
        </small>
      )}
    </>
  );
}

/** Project-wide find and replace with a preview of every match. */
export function FindReplace({ s }: { s: Studio }) {
  const [query, setQuery] = useState(""),
    [replacement, setReplacement] = useState(""),
    [options, setOptions] = useState<FindOptions>({}),
    [scope, setScope] = useState<Kind | "All">("All"),
    [excluded, exclude] = useState(new Set<string>()),
    [message, say] = useState("");
  const deferred = useDeferredValue(query);
  const filter = useMemo(
    () => (f: Field) =>
      (s.gameTools || f.kind !== "Dialogue") &&
      (scope === "All" || f.kind === scope),
    [scope, s.gameTools],
  );
  const result = useSearch(s.p, deferred, options, filter);
  useEffect(() => exclude(new Set()), [deferred, options, scope]);
  const selected = result.matches.filter((m) => !excluded.has(m.id));
  const viewer = s.user.role === "viewer";
  async function apply(all: boolean) {
    try {
      await s.save("Snapshot");
      const fieldsHit = new Set(result.matches.map((m) => m.field));
      const expected = new Map(
        result.list
          .filter((f) => fieldsHit.has(f.key))
          .map((f) => [f.key, f.value]),
      );
      const ids = all ? undefined : new Set(selected.map((m) => m.id));
      const run = (copy: Project) =>
        replaceAll(copy, deferred, options, replacement, {
          selected: ids,
          expected,
          filter,
        });
      // Count on a copy first so the notice reports what really changed.
      const trial = run(structuredClone(s.latest.current));
      if (!trial.count) {
        say(
          trial.skipped
            ? "The text changed since the search. Search again."
            : "Nothing to replace.",
        );
        return;
      }
      s.undoable("Replaced " + plural(trial.count, "match"), run);
      say(
        trial.skipped
          ? plural(trial.skipped, "field") +
              " changed since the search and " +
              (trial.skipped === 1 ? "was" : "were") +
              " skipped."
          : "",
      );
    } catch (e: any) {
      say(e.message);
    }
  }
  const toggle = (k: keyof FindOptions, label: string) => (
    <label>
      <input
        type="checkbox"
        checked={!!options[k]}
        onChange={(e) => setOptions({ ...options, [k]: e.target.checked })}
      />
      {label}
    </label>
  );
  return (
    <section className="stack find-replace">
      <h2>Find and replace</h2>
      <small>
        Searches scene text, titles, summaries, planning notes, chapter recaps,
        Codex entries, snippets, the timeline
        {s.gameTools ? ", maps and dialogue" : " and maps"}. Formatting and
        Codex links are kept.
      </small>
      <input
        type="search"
        placeholder="Find text"
        aria-label="Find text"
        value={query}
        aria-invalid={!!result.error}
        onChange={(e) => setQuery(e.target.value)}
      />
      <input
        placeholder="Replace with"
        aria-label="Replace with"
        value={replacement}
        disabled={viewer}
        onChange={(e) => setReplacement(e.target.value)}
      />
      <div className="find-options">
        {toggle("matchCase", "Match case")}
        {toggle("wholeWord", "Whole word")}
        {toggle("regex", "Regular expression")}
        <select
          aria-label="Search scope"
          value={scope}
          onChange={(e) => setScope(e.target.value as Kind | "All")}
        >
          <option value="All">Everywhere</option>
          {kinds
            .filter((k) => s.gameTools || k !== "Dialogue")
            .map((k) => (
              <option key={k}>{k}</option>
            ))}
        </select>
      </div>
      <small role="status">
        {result.error ||
          (result.pending
            ? "Searching…"
            : deferred
              ? plural(result.total, "match")
              : "")}
      </small>
      {options.regex && (
        <small>
          Use $1 or $&lt;name&gt; in the replacement for captured groups.
        </small>
      )}
      {!viewer && (
        <div className="flow">
          <button
            className="primary"
            disabled={!result.total || result.pending}
            onClick={() => apply(true)}
          >
            Replace all ({result.total})
          </button>
          <button
            disabled={
              !selected.length ||
              selected.length === result.total ||
              result.pending
            }
            onClick={() => apply(false)}
          >
            Replace selected ({selected.length})
          </button>
        </div>
      )}
      {message && <small role="alert">{message}</small>}
      <MatchList
        s={s}
        matches={result.matches}
        total={result.total}
        excluded={excluded}
        exclude={exclude}
        replacement={replacement}
        showReplacement={!!replacement && !options.regex}
      />
    </section>
  );
}

/**
 * Rename a Codex entry and replace its old name as a whole word in the
 * manuscript, notes, other entries and dialogue, after a preview.
 */
export function RenameEverywhere({
  s,
  entry,
  close,
}: {
  s: Studio;
  entry: Entry;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(entry.title),
    [excluded, exclude] = useState(new Set<string>());
  const old = entry.title;
  const filter = useMemo(() => {
    const include = renameFilter(entry.id);
    return (f: Field) => (s.gameTools || f.kind !== "Dialogue") && include(f);
  }, [entry.id, s.gameTools]);
  const result = useSearch(s.p, old.trim() ? old : "", renameOptions, filter);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const selected = result.matches.filter((m) => !excluded.has(m.id));
  const valid = !!name.trim() && name !== old;
  function apply() {
    const fieldsHit = new Set(result.matches.map((m) => m.field));
    const expected = new Map(
      result.list
        .filter((f) => fieldsHit.has(f.key))
        .map((f) => [f.key, f.value]),
    );
    // Unless some matches were unchecked, every mention changes.
    const ids =
      excluded.size || !s.gameTools
        ? new Set(selected.map((m) => m.id))
        : undefined;
    const run = (copy: Project) =>
      rename(copy, entry.id, name.trim(), ids, expected);
    const trial = run(structuredClone(s.latest.current));
    s.undoable(
      "Renamed " +
        (old || "entry") +
        " to " +
        name.trim() +
        (trial.count ? " · replaced " + plural(trial.count, "mention") : ""),
      run,
    );
    close();
  }
  return (
    <dialog
      ref={ref}
      className="wide find-replace"
      aria-label={"Rename " + (old || "entry") + " everywhere"}
      onClose={close}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="stack">
        <h2>Rename everywhere</h2>
        <label>
          New name
          <input
            value={name}
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <small role="status">
          {result.pending
            ? "Searching…"
            : old.trim()
              ? plural(result.total, "whole-word mention") +
                " of “" +
                old +
                "” (matching case) outside this entry's name."
              : "This entry has no name yet."}
        </small>
        <MatchList
          s={s}
          matches={result.matches}
          total={result.total}
          excluded={excluded}
          exclude={exclude}
          replacement={name}
          showReplacement={valid}
        />
        <div className="flow">
          <button
            className="primary"
            disabled={!valid || result.pending}
            onClick={apply}
          >
            {selected.length
              ? "Rename and replace " +
                plural(
                  excluded.size ? selected.length : result.total,
                  "mention",
                )
              : "Rename only"}
          </button>
          <button onClick={close}>Cancel</button>
        </div>
      </div>
    </dialog>
  );
}

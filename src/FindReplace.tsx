import "./find.css";
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Entry, Project } from "../shared/model";
import { list } from "./dates";
import type { Studio } from "./store";
import {
  carryOut,
  countPicked,
  everything,
  isPicked,
  renameOptions,
  setName,
  toggle,
  validate,
  type FindOptions,
  type Found,
  type Match,
  type Selection,
} from "./find";
import { createFinder, Superseded, type Job } from "./finder";
import {
  places,
  shownKinds,
  usualKinds,
  type Kind,
  type Label,
  type Target,
} from "./places";
import { number, plural, t } from "./i18n";

type SearchJob = Extract<Job, { type: "search" }>;
type Result = Found & {
  error: string;
  /** The question these matches answer, and the project they are in. */
  job?: SearchJob;
  project?: Project;
};
const nothing: Result = { matches: [], total: 0, counts: {}, error: "" };
const page = 300;
const matches = (n: number) =>
  plural(n, { one: "{n} match", other: "{n} matches" });
/** Where a match is, such as "1.2 The lighthouse · Summary" */
const written = (label: Label) =>
  label.map((x) => (typeof x === "string" ? x : t(x))).join(" · ");

/** A share between 0 and 1, shown only when something takes a while. */
function useProgress() {
  const [share, set] = useState<number>();
  const since = useRef(0);
  return {
    share,
    begin: () => (since.current = performance.now()),
    show(value: number) {
      if (performance.now() - since.current > 250) set(value);
    },
    end: () => set(undefined),
  };
}

/**
 * Searches in the background and carries out replacements. The number of
 * matches is always the true one, however few are listed.
 */
function useFinder(s: Studio, job: SearchJob | null, invalid = "") {
  const [finder] = useState(() => createFinder());
  const [result, setResult] = useState<Result>(nothing);
  const [busy, work] = useState(false);
  const progress = useProgress();
  const { p } = s;
  const report = useRef(progress);
  report.current = progress;
  // React may mount a component twice, so the worker starts when needed.
  useEffect(() => () => finder.stop(), [finder]);
  useEffect(() => {
    // Replacing goes on with the matches people looked at.
    if (busy) return;
    if (!job) {
      finder.stop();
      setResult(invalid ? { ...nothing, error: invalid } : nothing);
      return;
    }
    let current = true;
    report.current.begin();
    finder
      .ask(job, p, (share) => current && report.current.show(share))
      .then(
        (found) =>
          current && setResult({ ...found, error: "", job, project: p }),
        (error) =>
          current &&
          !(error instanceof Superseded) &&
          setResult({ ...nothing, error: error.message, job }),
      )
      .finally(() => current && report.current.end());
    return () => {
      current = false;
      report.current.end();
    };
  }, [finder, job, p, busy, invalid]);
  return {
    result,
    busy,
    share: progress.share,
    pending: !!job && result.job !== job,
    /** Works a replacement out, then changes the project in one step. */
    async replace(
      replacement: string,
      selection: Selection,
      done: (n: number) => string,
      also?: (p: Project) => void,
    ) {
      const { job, project } = result;
      if (!job || !project) return "";
      work(true);
      progress.begin();
      try {
        const plan = await finder.ask(
          {
            type: "plan",
            query: job.query,
            options: job.options,
            kinds: job.kinds,
            renaming: job.renaming,
            replacement,
            selection,
          },
          project,
          progress.show,
        );
        s.flushEdits();
        // Count first, so the notice reports what really changes.
        const { count: n, skipped } = carryOut(s.latest.current, plan, true);
        if (n || also)
          s.undoable(done(n), (copy) => {
            also?.(copy);
            carryOut(copy, plan);
          });
        return [
          !n && !also && !plan.refused && !skipped
            ? t("Nothing to replace.")
            : "",
          skipped
            ? plural(skipped, {
                one: "{n} text changed since the search and stayed as it is. Search again to include it.",
                other:
                  "{n} texts changed since the search and stayed as they are. Search again to include them.",
              })
            : "",
          plan.refused
            ? plural(plan.refused, {
                one: "{n} match stayed, as the new text is too long there or not allowed as a name for game code.",
                other:
                  "{n} matches stayed, as the new text is too long there or not allowed as a name for game code.",
              })
            : "",
        ]
          .filter(Boolean)
          .join(" ");
      } finally {
        progress.end();
        work(false);
      }
    },
  };
}

const signature = (m?: Match) =>
  m && [m.before, m.text, m.after].join("\u0000");
/**
 * The matches someone picked, for one search. When another writer changes the
 * text around a picked match, its number may mean another one, so the
 * selection starts over.
 */
function useSelection(result: Result, about: unknown) {
  const [selection, set] = useState(everything),
    [moved, setMoved] = useState(false);
  const seen = useRef(new Map<string, string | undefined>());
  useEffect(() => {
    set(everything);
    setMoved(false);
  }, [about]);
  const check = useEffectEvent(() => {
    if (!result.job || !selection.except.size) return;
    const now = new Map(result.matches.map((m) => [m.id, signature(m)]));
    for (const id of selection.except)
      if (now.get(id) !== seen.current.get(id)) {
        set(everything);
        setMoved(true);
        return;
      }
  });
  useEffect(() => check(), [result]);
  return {
    selection,
    moved,
    select(next: Selection) {
      const now = new Map(result.matches.map((m) => [m.id, signature(m)]));
      seen.current = new Map([...next.except].map((id) => [id, now.get(id)]));
      set(next);
      setMoved(false);
    },
  };
}
const movedNote = () =>
  t("The text around a match changed, so every match is selected again.");

/** Open the place a match belongs to. */
export function openTarget(s: Studio, to: Target) {
  const game = (page: string) => {
    s.setGame({ quest: to.type === "quest" ? to.id : undefined });
    s.jump("Game", page);
  };
  if (to.type === "scene" || to.type === "comment") s.go(to.id);
  else if (to.type === "drafts") {
    s.go(to.id);
    s.open("Drafts");
  } else if (to.type === "chapter") s.open("Chapter", to.id);
  else if (to.type === "act") s.open("Act", to.id);
  else if (to.type === "project") s.open("Project");
  else if (to.type === "entry") s.open("Codex entry", to.id);
  else if (to.type === "snippet") s.open("Snippet", to.id);
  else if (to.type === "chat") s.assistant(to.id);
  else if (to.type === "line") s.showLine(to.id);
  else if (to.type === "event") s.jump("World", "Timeline");
  else if (to.type === "map") s.jump("World", "Maps");
  else if (to.type === "quest") game("Quests");
  else if (to.type === "variable") game("State");
  else if (to.type === "schedule") game("Schedules");
  else if (to.type === "test") game("Routes");
  else if (to.type === "workshop") s.jump("Workshop");
  else if (to.type === "templates") {
    s.jump("Codex");
    s.setEntry("templates");
  } else if (to.type === "outline-templates") s.open("Add to outline");
  else if (to.type === "prompts") {
    s.open("Settings", "AI");
    s.setView("Settings:focus", "prompts");
  } else if (to.type === "trash") {
    s.open("Settings", "Project");
    s.setView("Settings:focus", "trash");
  } else if (to.type === "promise") {
    s.setBoard({ ...s.board, view: "Threads" });
    s.jump("Board");
  }
}

/** One match. Hundreds of them stay as they are while someone types. */
const Row = memo(function Row({
  match: m,
  order,
  picked,
  replacement,
  flip,
  visit,
}: {
  match: Match;
  order: number;
  picked: boolean;
  replacement?: string;
  flip: (id: string) => void;
  visit: (target: Target) => void;
}) {
  const place = written(m.label);
  return (
    <div className="find-hit" role="listitem">
      <input
        type="checkbox"
        aria-label={t("Include match {n} in {place}", { n: order, place })}
        checked={picked}
        onChange={() => flip(m.id)}
      />
      <p>
        {m.before && "…" + m.before}
        {replacement !== undefined ? (
          <>
            <del>{m.text}</del>
            <ins>{m.becomes ?? replacement}</ins>
          </>
        ) : (
          <mark>{m.text}</mark>
        )}
        {m.after && m.after + "…"}
      </p>
      <button type="button" onClick={() => visit(m.target)}>
        {t(m.kind)} · {place}
      </button>
    </div>
  );
});
/** Matches with context and a checkbox each. Unchecked matches stay as they are. */
function MatchList({
  matches: shown,
  total,
  selection,
  select,
  replacement,
  more,
  visit,
}: {
  matches: Match[];
  total: number;
  selection: Selection;
  select: (next: Selection) => void;
  /** The new text, or undefined to only show the matches. */
  replacement?: string;
  more: () => void;
  visit: (target: Target) => void;
}) {
  const chosen = countPicked(selection, total);
  const hidden = total - shown.length;
  const now = useRef({ selection, select, visit });
  now.current = { selection, select, visit };
  const flip = useCallback(
    (id: string) => now.current.select(toggle(now.current.selection, id)),
    [],
  );
  const go = useCallback((target: Target) => now.current.visit(target), []);
  return (
    <>
      {total > 1 && (
        <div className="flow">
          <label>
            <input
              type="checkbox"
              checked={chosen === total}
              ref={(box) => {
                if (box) box.indeterminate = chosen > 0 && chosen < total;
              }}
              onChange={() =>
                select({ all: chosen !== total, except: new Set() })
              }
            />
            {plural(total, {
              one: "Select all {n} match",
              other: "Select all {n} matches",
            })}
          </label>
          {hidden > 0 && (
            <button
              type="button"
              className="link"
              onClick={() =>
                select({
                  all: false,
                  except: new Set(shown.map((m) => m.id)),
                })
              }
            >
              {t("Select only the {n} shown", { n: shown.length })}
            </button>
          )}
        </div>
      )}
      <div className="find-results" role="list" aria-label={t("Matches")}>
        {shown.map((m, i) => (
          <Row
            key={m.id}
            match={m}
            order={i + 1}
            picked={isPicked(selection, m.id)}
            replacement={replacement}
            flip={flip}
            visit={go}
          />
        ))}
      </div>
      {hidden > 0 && (
        <div className="flow">
          <small>
            {selection.all
              ? t(
                  "Showing the first {shown} of {total}. The rest are selected too.",
                  { shown: shown.length, total },
                )
              : t(
                  "Showing the first {shown} of {total}. The rest are not selected.",
                  { shown: shown.length, total },
                )}
          </small>
          <button type="button" onClick={more}>
            {t("Show {n} more", { n: Math.min(page, hidden) })}
          </button>
        </div>
      )}
    </>
  );
}

/** "Everywhere", one group, or the groups someone chose. */
type Scope = { name: string; chosen: Kind[] };
const usual: Scope = { name: "All", chosen: [] };
function kindsOf(scope: Scope, game: boolean): Kind[] {
  if (scope.name === "All") return usualKinds(game);
  if (scope.name === "Choose")
    return shownKinds(game).filter((kind) => scope.chosen.includes(kind));
  return shownKinds(game).filter((kind) => kind === scope.name);
}
/** Where to look, and where else there are matches. */
function Places({
  s,
  scope,
  setScope,
  counts,
  busy,
}: {
  s: Studio;
  scope: Scope;
  setScope: (scope: Scope) => void;
  counts: Found["counts"];
  busy: boolean;
}) {
  const id = useId();
  const game = s.gameTools;
  const chosen = kindsOf(scope, game);
  const others = shownKinds(game).filter(
    (kind) => counts[kind] && !chosen.includes(kind),
  );
  // Dialogue stays in the project while the game tools are switched off.
  const away = game ? 0 : (counts.Dialogue ?? 0) + (counts["Game code"] ?? 0);
  return (
    <>
      <select
        aria-label={t("Search scope")}
        value={scope.name}
        disabled={busy}
        onChange={(e) =>
          setScope({ name: e.target.value, chosen: chosen.slice() })
        }
      >
        <option value="All">{t("Everywhere")}</option>
        {shownKinds(game).map((kind) => (
          <option key={kind} value={kind}>
            {t(kind)}
          </option>
        ))}
        <option value="Choose">{t("Choose places…")}</option>
      </select>
      {scope.name === "Choose" && (
        <fieldset className="find-places" disabled={busy}>
          <legend>{t("Places to search")}</legend>
          {shownKinds(game).map((kind, i) => (
            <label key={kind}>
              <input
                type="checkbox"
                checked={chosen.includes(kind)}
                aria-describedby={id + i}
                onChange={(e) =>
                  setScope({
                    name: "Choose",
                    chosen: e.target.checked
                      ? [...chosen, kind]
                      : chosen.filter((x) => x !== kind),
                  })
                }
              />
              <span>
                {t(kind)}
                {!!counts[kind] && " (" + number(counts[kind]) + ")"}
              </span>
              <small id={id + i}>{t(places[kind].covers)}.</small>
            </label>
          ))}
          <small>
            {t(
              "Never searched or changed: IDs, links between items, categories, types, statuses, dates, names of commenters, media, recorded takes, approved translations and the project dictionary.",
            )}
          </small>
        </fieldset>
      )}
      {others.length > 0 && (
        <div className="flow find-others">
          <small>
            {t("Not searched: {places}.", {
              places: list(
                others.map((kind) =>
                  t("{n} in {place}", { n: counts[kind]!, place: t(kind) }),
                ),
              ),
            })}
          </small>
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={() =>
              setScope({ name: "Choose", chosen: [...chosen, ...others] })
            }
          >
            {t("Search there too")}
          </button>
        </div>
      )}
      {away > 0 && (
        <small>
          {plural(away, {
            one: "{n} match in dialogue and quests stays as it is. Turn on the game tools to include it.",
            other:
              "{n} matches in dialogue and quests stay as they are. Turn on the game tools to include them.",
          })}
        </small>
      )}
    </>
  );
}
const Progress = ({ label, share }: { label: string; share?: number }) =>
  share === undefined ? null : (
    <div className="flow find-progress">
      <progress aria-label={label} value={share} />
      <small aria-hidden="true">
        {label} {Math.floor(share * 100)}%
      </small>
    </div>
  );

/** Project-wide find and replace with a preview of every match. */
export function FindReplace({ s }: { s: Studio }) {
  const [query, setQuery] = useState(""),
    [replacement, setReplacement] = useState(""),
    [options, setOptions] = useState<FindOptions>({}),
    [scope, setScope] = useState(usual),
    [limit, setLimit] = useState(page),
    [message, say] = useState("");
  const deferred = useDeferredValue(query),
    preview = useDeferredValue(replacement);
  const invalid = deferred ? validate(deferred, options) : "";
  const { gameTools } = s;
  const job = useMemo<SearchJob | null>(
    () =>
      deferred && !invalid
        ? {
            type: "search",
            query: deferred,
            options,
            kinds: kindsOf(scope, gameTools),
            limit,
            replacement: options.regex ? preview : undefined,
          }
        : null,
    [deferred, invalid, options, scope, gameTools, limit, preview],
  );
  const { result, pending, busy, share, replace } = useFinder(s, job, invalid);
  const about = useMemo(
    () => [deferred, options, scope],
    [deferred, options, scope],
  );
  const { selection, select, moved } = useSelection(result, about);
  useEffect(() => setLimit(page), [about]);
  const chosen = countPicked(selection, result.total);
  const viewer = s.user.role === "viewer";
  const wait = pending || busy || query !== deferred;
  async function apply(selection: Selection) {
    say("");
    try {
      await s.save("Snapshot");
      say(
        await replace(replacement, selection, (n) =>
          plural(n, {
            one: "Replaced {n} match",
            other: "Replaced {n} matches",
          }),
        ),
      );
    } catch (e: any) {
      say(t(e));
    }
  }
  const toggleOption = (k: keyof FindOptions, label: string) => (
    <label>
      <input
        type="checkbox"
        checked={!!options[k]}
        disabled={busy}
        onChange={(e) => setOptions({ ...options, [k]: e.target.checked })}
      />
      {label}
    </label>
  );
  return (
    <section className="stack find-replace">
      <h2>{t("Find and replace")}</h2>
      <small>
        {gameTools
          ? t(
              "Searches the whole project except chats, saved drafts, the trash and names your game code uses. Choose places to include them. Formatting and Codex links are kept.",
            )
          : t(
              "Searches the whole project except chats, saved drafts and the trash. Choose places to include them. Formatting and Codex links are kept.",
            )}
      </small>
      <input
        type="search"
        placeholder={t("Find text")}
        aria-label={t("Find text")}
        value={query}
        readOnly={busy}
        aria-invalid={!!result.error}
        onChange={(e) => setQuery(e.target.value)}
      />
      <input
        placeholder={t("Replace with")}
        aria-label={t("Replace with")}
        value={replacement}
        disabled={viewer}
        readOnly={busy}
        onChange={(e) => setReplacement(e.target.value)}
      />
      <div className="find-options">
        {toggleOption("matchCase", t("Match case"))}
        {toggleOption("wholeWord", t("Whole word"))}
        {toggleOption("regex", t("Regular expression"))}
        <Places
          s={s}
          scope={scope}
          setScope={setScope}
          counts={result.counts}
          busy={busy}
        />
      </div>
      <small role="status">
        {t(result.error) ||
          (deferred ? (pending ? t("Searching…") : matches(result.total)) : "")}
      </small>
      <Progress label={busy ? t("Replacing") : t("Searching")} share={share} />
      {options.regex && (
        <small>
          {t("Use $1 or $<name> in the replacement for captured groups.")}
        </small>
      )}
      {!viewer && (
        <div className="flow">
          <button
            className="primary"
            disabled={!result.total || wait}
            onClick={() => apply(everything)}
          >
            {t("Replace all ({n})", { n: result.total })}
          </button>
          <button
            disabled={!chosen || chosen === result.total || wait}
            onClick={() => apply(selection)}
          >
            {t("Replace selected ({n})", { n: chosen })}
          </button>
        </div>
      )}
      {(message || moved) && (
        <small role="alert">{message || movedNote()}</small>
      )}
      <MatchList
        matches={result.matches}
        total={result.total}
        selection={selection}
        select={select}
        more={() => setLimit(limit + page)}
        visit={(target) => openTarget(s, target)}
        replacement={
          viewer || (!preview && !options.regex) ? undefined : preview
        }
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
  // Asked before the name field takes the focus.
  const [opener] = useState(() => document.activeElement);
  const [name, setNew] = useState(entry.title),
    [scope, setScope] = useState(usual),
    [limit, setLimit] = useState(page),
    [message, say] = useState("");
  const old = entry.title;
  const { gameTools } = s;
  const job = useMemo<SearchJob | null>(
    () =>
      old.trim()
        ? {
            type: "search",
            query: old,
            options: renameOptions,
            kinds: kindsOf(scope, gameTools),
            limit,
            renaming: entry.id,
          }
        : null,
    [old, scope, gameTools, limit, entry.id],
  );
  const { result, pending, busy, share, replace } = useFinder(s, job);
  const { selection, select, moved } = useSelection(result, scope);
  useEffect(() => setLimit(page), [scope]);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (opener instanceof HTMLElement && opener.isConnected)
        opener.focus({ preventScroll: true });
    };
  }, [opener]);
  const chosen = countPicked(selection, result.total);
  const valid = !!name.trim() && name !== old;
  async function apply() {
    const next = name.trim();
    const rename = (p: Project) => setName(p, entry.id, next);
    const names = { old: old || t("entry"), new: next };
    const notice = (n: number) =>
      n
        ? plural(
            n,
            {
              one: "Renamed {old} to {new} · replaced {n} mention",
              other: "Renamed {old} to {new} · replaced {n} mentions",
            },
            names,
          )
        : t("Renamed {old} to {new}", names);
    try {
      if (!chosen) s.undoable(notice(0), rename);
      else {
        const left = await replace(next, selection, notice, rename);
        if (left) return say(left);
      }
      close();
    } catch (e: any) {
      say(t(e));
    }
  }
  const leave = () => !busy && close();
  return (
    <dialog
      ref={ref}
      className="wide find-replace"
      aria-label={
        old
          ? t("Rename {name} everywhere", { name: old })
          : t("Rename entry everywhere")
      }
      onClose={() => {
        if (ref.current?.isConnected && !ref.current.open) close();
      }}
      onCancel={(e) => {
        e.preventDefault();
        leave();
      }}
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void apply();
        }}
      >
        <h2>{t("Rename everywhere")}</h2>
        <label>
          {t("New name")}
          <input
            value={name}
            autoFocus
            readOnly={busy}
            onChange={(e) => setNew(e.target.value)}
          />
        </label>
        <div className="find-options">
          <Places
            s={s}
            scope={scope}
            setScope={setScope}
            counts={result.counts}
            busy={busy}
          />
        </div>
        <small role="status">
          {t(result.error) ||
            (!old.trim()
              ? t("This entry has no name yet.")
              : pending
                ? t("Searching…")
                : plural(
                    result.total,
                    {
                      one: "{n} whole-word mention of “{name}” (matching case) outside this entry's name.",
                      other:
                        "{n} whole-word mentions of “{name}” (matching case) outside this entry's name.",
                    },
                    { name: old },
                  ))}
        </small>
        <Progress
          label={busy ? t("Replacing") : t("Searching")}
          share={share}
        />
        {(message || moved) && (
          <small role="alert">{message || movedNote()}</small>
        )}
        <MatchList
          matches={result.matches}
          total={result.total}
          selection={selection}
          select={select}
          more={() => setLimit(limit + page)}
          visit={(target) => {
            close();
            openTarget(s, target);
          }}
          replacement={valid ? name.trim() : undefined}
        />
        <div className="flow">
          <button className="primary" disabled={!valid || pending || busy}>
            {chosen
              ? plural(chosen, {
                  one: "Rename and replace {n} mention",
                  other: "Rename and replace {n} mentions",
                })
              : t("Rename only")}
          </button>
          <button type="button" disabled={busy} onClick={close}>
            {t("Cancel")}
          </button>
        </div>
      </form>
    </dialog>
  );
}

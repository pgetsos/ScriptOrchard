import "./statistics.css";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { toCsv } from "../shared/csv";
import {
  addDays,
  addMonths,
  dayHere,
  monthOf,
  noRest,
  streaks,
  sums,
  weekOf,
  weekday,
  type Rest,
  type Writing,
} from "../shared/writingDays";
import { api, type Studio } from "./store";
import { ask, notify } from "./ui";

const number = (n: number) => n.toLocaleString().replace("-", "\u2212");
const plural = (n: number, one: string, more = one + "s") =>
  number(n) + " " + (n === 1 ? one : more);
/** A date in the words of the reader, whatever the time zone. */
const written = (day: string, how: Intl.DateTimeFormatOptions) =>
  new Date(day + "T00:00:00Z").toLocaleDateString(undefined, {
    timeZone: "UTC",
    ...how,
  });
const wholeDate = (day: string) =>
  written(day, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
/** The day a week starts with here, where the browser knows. Else Monday. */
function firstWeekday(): number {
  try {
    const locale = new Intl.Locale(navigator.language) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    return ((locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 1) % 7;
  } catch {
    return 1;
  }
}
function save(name: string, rows: string[][]) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" }),
  );
  link.download = name + "-" + dayHere() + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
/** The date and time where the writer is, so that a spreadsheet can sort it. */
const moment = (ms: number) => {
  const at = new Date(ms);
  return dayHere(at) + " " + at.toTimeString().slice(0, 5);
};

/** The writing days, streaks and sprints of the person who is signed in. */
export function Statistics({ s }: { s: Studio }) {
  const [data, setData] = useState<Writing>();
  const [problem, setProblem] = useState("");
  const [round, again] = useState(0);
  const { save: store } = s;
  const storeFirst = useRef(store);
  useEffect(() => {
    let live = true;
    void (async () => {
      // Words that were just written belong to the picture.
      await storeFirst.current().catch(() => {});
      try {
        const found = await api<Writing>("writing");
        if (live) setData(found);
      } catch (e) {
        if (!live) return;
        setProblem(
          e instanceof TypeError
            ? "Your statistics are on the server, which can’t be reached now."
            : (e as Error).message,
        );
      }
    })();
    return () => {
      live = false;
    };
  }, [round]);
  if (problem)
    return (
      <div className="stack">
        <p role="alert">{problem}</p>
        <button
          className="secondary"
          onClick={() => {
            setProblem("");
            again(round + 1);
          }}
        >
          Try again
        </button>
      </div>
    );
  if (!data) return <p role="status">Loading statistics…</p>;
  return <Overview data={data} change={setData} />;
}

function Overview({
  data,
  change,
}: {
  data: Writing;
  change: (next: Writing) => void;
}) {
  const [project, choose] = useState("*");
  const { projects, rest, sprints } = data;
  const today = dayHere(),
    [first] = useState(firstWeekday);
  const titles = useMemo(() => {
    const known = new Map(projects.map((x) => [x.id, x.title || "Untitled"]));
    return (book: string) =>
      known.get(book) ??
      (book ? "A project you can’t open any more" : "Deleted projects");
  }, [projects]);
  const books = useMemo(
    () => [...new Set(data.days.map((x) => x.book))],
    [data.days],
  );
  const days = useMemo(
    () =>
      project === "*" ? data.days : data.days.filter((x) => x.book === project),
    [data.days, project],
  );
  const { current, best } = useMemo(
    () =>
      streaks(
        data.days.map((x) => x.day),
        rest,
        today,
      ),
    [data.days, rest, today],
  );
  const perDay = useMemo(() => sums(days, (x) => x.day), [days]);
  const between = (from: string) =>
    [...perDay].reduce((n, [day, words]) => (day >= from ? n + words : n), 0);

  async function setRest(next: Rest) {
    const before = data;
    change({ ...data, rest: next });
    try {
      await api("writing/rest", "PUT", next);
    } catch (e) {
      change(before);
      notify("Your days of rest were not saved. " + (e as Error).message, {
        tone: "error",
      });
    }
  }
  async function forget() {
    const sure = await ask({
      title: "Delete your statistics?",
      body: "Your writing days, sprints and days of rest are deleted for good. Your texts, and the daily totals of projects, stay.",
      confirm: "Delete statistics",
      danger: true,
    });
    if (!sure) return;
    try {
      await api("writing", "DELETE", { everything: true });
      change({ ...data, days: [], sprints: [], rest: noRest });
    } catch (e) {
      notify("Nothing was deleted. " + (e as Error).message, { tone: "error" });
    }
  }
  return (
    <div className="stack statistics">
      <p className="dim">
        Only you can see this page. Words are those you added less those you
        removed, on the days you wrote them. Streaks count all your projects.
      </p>
      {books.length > 1 && (
        <label>
          Project
          <select value={project} onChange={(e) => choose(e.target.value)}>
            <option value="*">All projects</option>
            {books.map((book) => (
              <option key={book} value={book}>
                {titles(book)}
              </option>
            ))}
          </select>
        </label>
      )}
      <dl className="figures">
        <div>
          <dt>Current streak</dt>
          <dd>{plural(current, "day")}</dd>
        </div>
        <div>
          <dt>Longest streak</dt>
          <dd>{plural(best, "day")}</dd>
        </div>
        <div>
          <dt>This week</dt>
          <dd>{plural(between(weekOf(today, first)), "word")}</dd>
        </div>
        <div>
          <dt>This month</dt>
          <dd>{plural(between(monthOf(today)), "word")}</dd>
        </div>
      </dl>
      <Calendar
        key={project}
        perDay={perDay}
        rest={rest}
        setRest={setRest}
        first={first}
        today={today}
      />
      <fieldset className="rest-days">
        <legend>Days of rest every week</legend>
        <small>A streak goes on over them.</small>
        <div>
          {[0, 1, 2, 3, 4, 5, 6]
            .map((n) => (n + first) % 7)
            .map((n) => (
              <label key={n}>
                <input
                  type="checkbox"
                  checked={rest.weekdays.includes(n)}
                  onChange={(e) =>
                    void setRest({
                      ...rest,
                      weekdays: e.target.checked
                        ? [...rest.weekdays, n]
                        : rest.weekdays.filter((x) => x !== n),
                    })
                  }
                />
                {weekdayName(n, "long")}
              </label>
            ))}
        </div>
      </fieldset>
      <Periods perDay={perDay} first={first} today={today} />
      {project === "*" && books.length > 1 && (
        <Bars
          title="Words by project"
          head="Project"
          rows={[...sums(data.days, (x) => x.book)]
            .sort((a, b) => b[1] - a[1])
            .map(([book, words]) => ({
              key: book,
              label: titles(book),
              words,
            }))}
        />
      )}
      <Sprints list={sprints} />
      <div className="flow">
        <button
          className="secondary"
          disabled={!data.days.length}
          onClick={() =>
            save("writing-days", [
              ["date", "project", "words"],
              ...data.days.map((x) => [x.day, titles(x.book), "" + x.words]),
            ])
          }
        >
          Export days as CSV
        </button>
        <button
          className="secondary"
          disabled={!sprints.length}
          onClick={() =>
            save("sprints", [
              ["start", "minutes", "words"],
              ...sprints.map((x) => [
                moment(x.start),
                "" + x.minutes,
                "" + x.words,
              ]),
            ])
          }
        >
          Export sprints as CSV
        </button>
        <button className="danger" onClick={() => void forget()}>
          Delete my statistics
        </button>
      </div>
    </div>
  );
}

const weekdayName = (n: number, weekday: "short" | "long") =>
  // 4 January 2026 was a Sunday.
  written(addDays("2026-01-04", n), { weekday });

function Calendar({
  perDay,
  rest,
  setRest,
  first,
  today,
}: {
  perDay: ReadonlyMap<string, number>;
  rest: Rest;
  setRest: (next: Rest) => Promise<void>;
  first: number;
  today: string;
}) {
  const [day, pick] = useState(today);
  const grid = useRef<HTMLTableElement>(null);
  const month = monthOf(day);
  const most = Math.max(1, ...perDay.values());
  const weeks: string[][] = [];
  for (let at = weekOf(month, first); at < addMonths(month, 1);)
    weeks.push(
      Array.from({ length: 7 }, () => {
        const now = at;
        at = addDays(at, 1);
        return now;
      }),
    );
  const weekly = (x: string) => rest.weekdays.includes(weekday(x)),
    single = (x: string) => rest.days.includes(x);
  /** What a day says, also for those who can't see its shade. */
  const about = (x: string) => {
    const words = perDay.get(x);
    return [
      words === undefined
        ? x > today
          ? ""
          : "no words"
        : plural(words, "word"),
      weekly(x) || single(x) ? "day of rest" : "",
    ]
      .filter(Boolean)
      .join(", ");
  };
  /** The same place in another month, or its last day. */
  function turn(months: number) {
    const next = addMonths(month, months),
      last = addDays(addMonths(next, 1), -1);
    const same = next.slice(0, 8) + day.slice(8);
    pick(same > last ? last : same);
  }
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    grid.current?.querySelector<HTMLElement>("[tabindex='0']")?.focus();
  }, [day]);
  function key(e: KeyboardEvent) {
    const right =
      getComputedStyle(e.currentTarget).direction === "rtl" ? -1 : 1;
    const step = {
      ArrowRight: right,
      ArrowLeft: -right,
      ArrowDown: 7,
      ArrowUp: -7,
    }[e.key];
    if (step) pick(addDays(day, step));
    else if (e.key === "PageDown") turn(1);
    else if (e.key === "PageUp") turn(-1);
    else return;
    e.preventDefault();
    moved.current = true;
  }
  const name = written(month, { month: "long", year: "numeric" });
  const compact = new Intl.NumberFormat(undefined, {
    notation: "compact",
    maximumFractionDigits: 1,
  });
  const words = perDay.get(day);
  return (
    <section aria-label="Calendar">
      <div className="calendar-head">
        <h3 aria-live="polite">{name}</h3>
        <button
          className="icon"
          title="Previous month"
          aria-label="Previous month"
          onClick={() => turn(-1)}
        >
          <ChevronLeft className="mirror" />
        </button>
        <button
          className="icon"
          title="Next month"
          aria-label="Next month"
          onClick={() => turn(1)}
        >
          <ChevronRight className="mirror" />
        </button>
      </div>
      <table className="calendar" ref={grid} onKeyDown={key}>
        <thead>
          <tr>
            {weeks[0].map((x) => (
              <th key={x} scope="col">
                <span aria-hidden="true">
                  {weekdayName(weekday(x), "short")}
                </span>
                <span className="sr-only">
                  {weekdayName(weekday(x), "long")}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week[0]}>
              {week.map((x) => {
                if (monthOf(x) !== month) return <td key={x} />;
                const n = perDay.get(x);
                return (
                  <td key={x}>
                    <button
                      // Four shades are as many as can be told apart.
                      data-level={
                        n === undefined
                          ? undefined
                          : Math.max(1, Math.ceil((4 * n) / most))
                      }
                      data-today={x === today || undefined}
                      tabIndex={x === day ? 0 : -1}
                      aria-pressed={x === day}
                      onClick={() => pick(x)}
                    >
                      <span>{Number(x.slice(8))}</span>
                      <span className="sr-only">
                        {[" " + wholeDate(x), about(x)]
                          .filter(Boolean)
                          .join(": ")}
                      </span>
                      <small aria-hidden="true">
                        {n !== undefined
                          ? compact.format(n).replace("-", "\u2212")
                          : weekly(x) || single(x)
                            ? "rest"
                            : ""}
                      </small>
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="calendar-day">
        <p>
          <strong>{wholeDate(day)}</strong>
          <br />
          {about(day) || "Still to come"}
        </p>
        {/* A day with words counts, also when it was meant for rest. */}
        {!weekly(day) && (single(day) || words === undefined) && (
          <button
            className="secondary"
            onClick={() =>
              void setRest({
                ...rest,
                days: single(day)
                  ? rest.days.filter((x) => x !== day)
                  : [...rest.days, day],
              })
            }
          >
            {single(day) ? "Not a day of rest" : "Make it a day of rest"}
          </button>
        )}
      </div>
    </section>
  );
}

type Row = { key: string; label: string; words: number };
/** Numbers with a bar each, which says the same without any colour. */
function Bars({
  title,
  head,
  rows,
  children,
}: {
  title: string;
  head: string;
  rows: Row[];
  children?: React.ReactNode;
}) {
  const most = Math.max(1, ...rows.map((x) => Math.abs(x.words)));
  return (
    <section aria-label={title}>
      <div className="calendar-head">
        <h3>{title}</h3>
        {children}
      </div>
      <table className="bars">
        <thead className="sr-only">
          <tr>
            <th scope="col">{head}</th>
            <th scope="col">Words</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, label, words }) => (
            <tr key={key}>
              <th scope="row">{label}</th>
              <td>
                <span
                  className="amount"
                  data-less={words < 0 || undefined}
                  style={{ inlineSize: (100 * Math.abs(words)) / most + "%" }}
                />
              </td>
              <td>{number(words)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const shownAtOnce = 12;
function Periods({
  perDay,
  first,
  today,
}: {
  perDay: ReadonlyMap<string, number>;
  first: number;
  today: string;
}) {
  const [months, byMonth] = useState(false);
  const [length, more] = useState(shownAtOnce);
  const start = (day: string) => (months ? monthOf(day) : weekOf(day, first));
  const back = (from: string) =>
    months ? addMonths(from, -1) : addDays(from, -7);
  const totals = sums(
    [...perDay].map(([day, words]) => ({ day, words, book: "" })),
    (x) => start(x.day),
  );
  const oldest = [...totals.keys()].sort()[0] ?? start(today);
  const rows: Row[] = [];
  for (let at = start(today); rows.length < length; at = back(at)) {
    // A few empty ones at first, so that one week isn't alone in the picture.
    if (at < oldest && rows.length >= 4) break;
    rows.push({
      key: at,
      label: written(
        at,
        months
          ? { month: "short", year: "numeric" }
          : {
              day: "numeric",
              month: "short",
              // Only where it isn’t this one.
              year:
                at.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric",
            },
      ),
      words: totals.get(at) ?? 0,
    });
  }
  return (
    <>
      <Bars
        title={months ? "Words per month" : "Words per week"}
        head={months ? "Month" : "Week from"}
        rows={rows}
      >
        <select
          aria-label="Period"
          value={months ? "months" : "weeks"}
          onChange={(e) => {
            byMonth(e.target.value === "months");
            more(shownAtOnce);
          }}
        >
          <option value="weeks">Weeks</option>
          <option value="months">Months</option>
        </select>
      </Bars>
      {rows.at(-1)!.key > oldest && (
        <button className="earlier" onClick={() => more(length + shownAtOnce)}>
          Show earlier {months ? "months" : "weeks"}
        </button>
      )}
    </>
  );
}

function Sprints({ list }: { list: Writing["sprints"] }) {
  const [length, more] = useState(10);
  return (
    <section aria-label="Sprints">
      <h3>Sprints</h3>
      {list.length ? (
        <table className="sprints">
          <thead>
            <tr>
              <th scope="col">Start</th>
              <th scope="col">Minutes</th>
              <th scope="col">Words</th>
            </tr>
          </thead>
          <tbody>
            {list.slice(0, length).map((x) => (
              <tr key={x.id}>
                <th scope="row">
                  {new Date(x.start).toLocaleString(undefined, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </th>
                <td>{x.minutes}</td>
                <td>{number(x.words)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="dim">
          No sprints yet. Start one from the writing goals below a scene.
        </p>
      )}
      {list.length > length && (
        <button className="earlier" onClick={() => more(length + 30)}>
          Show earlier sprints
        </button>
      )}
    </section>
  );
}

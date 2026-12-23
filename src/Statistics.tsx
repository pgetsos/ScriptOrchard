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
import { compact, dayAs, firstWeekday, moment } from "./dates";
import { api, type Studio } from "./store";
import { ask, notify } from "./ui";
import { number, plural, t } from "./i18n";

const minus = (text: string) => text.replace("-", "\u2212");
const signed = (n: number) => minus(number(n));
const wordsIn = (n: number) =>
  plural(n, { one: "{n} word", other: "{n} words" }, { n: signed(n) });
const daysIn = (n: number) => plural(n, { one: "{n} day", other: "{n} days" });
const wholeDate = (day: string) =>
  dayAs(day, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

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
const sortable = (ms: number) => {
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
            ? t(
                "Your statistics are on the server, which can’t be reached now.",
              )
            : t(e as Error),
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
          {t("Try again")}
        </button>
      </div>
    );
  if (!data) return <p role="status">{t("Loading statistics…")}</p>;
  return <Overview data={data} change={setData} />;
}

/** Projects without a name. Files say it in English. */
// i18n
const nameless = {
  untitled: "Untitled",
  closed: "A project you can’t open any more",
  deleted: "Deleted projects",
};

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
    const known = new Map(projects.map((x) => [x.id, x.title]));
    return (book: string, say: (text: string) => string = t) =>
      known.get(book) ||
      say(
        known.has(book)
          ? nameless.untitled
          : book
            ? nameless.closed
            : nameless.deleted,
      );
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
      notify(t("Your days of rest were not saved.") + " " + t(e as Error), {
        tone: "error",
      });
    }
  }
  async function forget() {
    const sure = await ask({
      title: t("Delete your statistics?"),
      body: t(
        "Your writing days, sprints and days of rest are deleted for good. Your texts, and the daily totals of projects, stay.",
      ),
      confirm: t("Delete statistics"),
      danger: true,
    });
    if (!sure) return;
    try {
      await api("writing", "DELETE", { everything: true });
      change({ ...data, days: [], sprints: [], rest: noRest });
    } catch (e) {
      notify(t("Nothing was deleted.") + " " + t(e as Error), {
        tone: "error",
      });
    }
  }
  return (
    <div className="stack statistics">
      <p className="dim">
        {t(
          "Only you can see this page. Words are those you added less those you removed, on the days you wrote them. Streaks count all your projects.",
        )}
      </p>
      {books.length > 1 && (
        <label>
          {t("Project")}
          <select value={project} onChange={(e) => choose(e.target.value)}>
            <option value="*">{t("All projects")}</option>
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
          <dt>{t("Current streak")}</dt>
          <dd>{daysIn(current)}</dd>
        </div>
        <div>
          <dt>{t("Longest streak")}</dt>
          <dd>{daysIn(best)}</dd>
        </div>
        <div>
          <dt>{t("This week")}</dt>
          <dd>{wordsIn(between(weekOf(today, first)))}</dd>
        </div>
        <div>
          <dt>{t("This month")}</dt>
          <dd>{wordsIn(between(monthOf(today)))}</dd>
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
        <legend>{t("Days of rest every week")}</legend>
        <small>{t("A streak goes on over them.")}</small>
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
          title={t("Words by project")}
          head={t("Project")}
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
              ...data.days.map((x) => [
                x.day,
                titles(x.book, String),
                "" + x.words,
              ]),
            ])
          }
        >
          {t("Export days as CSV")}
        </button>
        <button
          className="secondary"
          disabled={!sprints.length}
          onClick={() =>
            save("sprints", [
              ["start", "minutes", "words"],
              ...sprints.map((x) => [
                sortable(x.start),
                "" + x.minutes,
                "" + x.words,
              ]),
            ])
          }
        >
          {t("Export sprints as CSV")}
        </button>
        <button className="danger" onClick={() => void forget()}>
          {t("Delete my statistics")}
        </button>
      </div>
    </div>
  );
}

const weekdayName = (n: number, weekday: "short" | "long") =>
  // 4 January 2026 was a Sunday.
  dayAs(addDays("2026-01-04", n), { weekday });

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
      words === undefined ? (x > today ? "" : t("no words")) : wordsIn(words),
      weekly(x) || single(x) ? t("day of rest") : "",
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
  const name = dayAs(month, { month: "long", year: "numeric" });
  const words = perDay.get(day);
  return (
    <section aria-label={t("Calendar")}>
      <div className="calendar-head">
        <h3 aria-live="polite">{name}</h3>
        <button
          className="icon"
          title={t("Previous month")}
          aria-label={t("Previous month")}
          onClick={() => turn(-1)}
        >
          <ChevronLeft className="mirror" />
        </button>
        <button
          className="icon"
          title={t("Next month")}
          aria-label={t("Next month")}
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
                          ? minus(compact(n))
                          : weekly(x) || single(x)
                            ? t("rest")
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
          {about(day) || t("Still to come")}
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
            {single(day) ? t("Not a day of rest") : t("Make it a day of rest")}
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
            <th scope="col">{t("Words")}</th>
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
              <td>{signed(words)}</td>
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
      label: dayAs(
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
        title={months ? t("Words per month") : t("Words per week")}
        head={months ? t("Month") : t("Week from")}
        rows={rows}
      >
        <select
          aria-label={t("Period")}
          value={months ? "months" : "weeks"}
          onChange={(e) => {
            byMonth(e.target.value === "months");
            more(shownAtOnce);
          }}
        >
          <option value="weeks">{t("Weeks")}</option>
          <option value="months">{t("Months")}</option>
        </select>
      </Bars>
      {rows.at(-1)!.key > oldest && (
        <button className="earlier" onClick={() => more(length + shownAtOnce)}>
          {months ? t("Show earlier months") : t("Show earlier weeks")}
        </button>
      )}
    </>
  );
}

function Sprints({ list }: { list: Writing["sprints"] }) {
  const [length, more] = useState(10);
  return (
    <section aria-label={t("Sprints")}>
      <h3>{t("Sprints")}</h3>
      {list.length ? (
        <table className="sprints">
          <thead>
            <tr>
              <th scope="col">{t("Start")}</th>
              <th scope="col">{t("Minutes")}</th>
              <th scope="col">{t("Words")}</th>
            </tr>
          </thead>
          <tbody>
            {list.slice(0, length).map((x) => (
              <tr key={x.id}>
                <th scope="row">{moment(x.start)}</th>
                <td>{x.minutes}</td>
                <td>{signed(x.words)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="dim">
          {t("No sprints yet. Start one from the writing goals below a scene.")}
        </p>
      )}
      {list.length > length && (
        <button className="earlier" onClick={() => more(length + 30)}>
          {t("Show earlier sprints")}
        </button>
      )}
    </section>
  );
}

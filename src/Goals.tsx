import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Target, X } from "lucide-react";
import { outline, type Scene } from "../shared/model";
import { api, book, useSaveStatus, type Studio } from "./store";
import { manuscriptWords } from "../shared/text";
import {
  pace,
  sessionWords,
  share,
  signed,
  todayWords,
  localDay,
  type Activity,
} from "./wordGoals";
import { composing } from "./keys";
import { number, plural, t } from "./i18n";

const SprintStart = lazy(() =>
  import("./Sprint").then((m) => ({ default: m.SprintStart })),
);

// Manuscript words when this browser tab first showed a goal, per project.
const started = Date.now();
const sessionStart = new Map<string, number>();
// Editors in split view and Review share one request per save.
let recent: { at: number; request: Promise<Activity[]> } | undefined;
function fetchActivity() {
  if (!recent || Date.now() - recent.at > 1000)
    recent = { at: Date.now(), request: api<Activity[]>("activity") };
  return recent.request;
}

/** Total manuscript words, recomputed only for changed scenes. */
export function useManuscriptWords(s: Studio) {
  return useMemo(() => manuscriptWords(s.rows.map((r) => r.scene)), [s.rows]);
}

/**
 * The server's daily word log, refreshed after every save. Words typed since
 * the last refresh are added so today's count moves while writing.
 */
export function useActivity(s: Studio) {
  const total = useManuscriptWords(s);
  if (!sessionStart.has(book)) sessionStart.set(book, total);
  const [log, setLog] = useState<Activity[]>([]);
  const [base, setBase] = useState<number | null>(null);
  const first = useRef(true);
  const status = useSaveStatus(s);
  // The daily word log is for the people who write.
  const viewer = s.user.role === "viewer";
  useEffect(() => {
    if (viewer || (status !== "Saved" && !first.current)) return;
    first.current = false;
    let live = true;
    const timer = setTimeout(() => {
      const words = manuscriptWords(
        outline(s.latest.current).map((r) => r.scene),
      );
      fetchActivity()
        .then((list) => {
          if (!live) return;
          setLog(list);
          setBase(words);
        })
        .catch(() => {});
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [status, s.latest, viewer]);
  const day = localDay();
  return {
    log,
    day,
    total,
    today: todayWords(log, day, base === null ? 0 : total - base),
    session: sessionWords(total, sessionStart.get(book)!),
  };
}

const int = (value: string) => Math.max(0, Math.round(Number(value) || 0));

/** Goal fields shared by the editor footer and Review. */
export function GoalFields({ s, scene }: { s: Studio; scene?: Scene }) {
  const viewer = s.user.role === "viewer";
  return (
    <div className="goal-fields">
      <label>
        {t("Daily word goal")}
        <input
          type="number"
          min={0}
          step={50}
          value={s.p.goal || 0}
          disabled={viewer}
          onChange={(e) => s.update((p) => (p.goal = int(e.target.value)))}
        />
      </label>
      {scene && (
        <label>
          {t("Scene word target")}
          <input
            type="number"
            min={0}
            step={50}
            value={scene.target || 0}
            disabled={viewer}
            onChange={(e) =>
              s.update((p) => {
                const x = outline(p).find((r) => r.scene.id === scene.id);
                if (!x) return;
                const value = int(e.target.value);
                if (value) x.scene.target = value;
                else delete x.scene.target;
              })
            }
          />
        </label>
      )}
      <label>
        {t("Manuscript word target")}
        <input
          type="number"
          min={0}
          step={1000}
          value={s.p.totalTarget || 0}
          disabled={viewer}
          onChange={(e) =>
            s.update((p) => {
              const value = int(e.target.value);
              if (value) p.totalTarget = value;
              else delete p.totalTarget;
            })
          }
        />
      </label>
      <label>
        {t("Deadline")}
        <input
          type="date"
          value={s.p.deadline || ""}
          disabled={viewer}
          onChange={(e) =>
            s.update((p) => {
              const value = e.target.value;
              if (/^\d{4}-\d{2}-\d{2}$/.test(value)) p.deadline = value;
              else delete p.deadline;
            })
          }
        />
      </label>
    </div>
  );
}

/** One sentence on the manuscript target and the daily pace it needs. */
export function paceText(
  s: Studio,
  total: number,
  today: number,
  day = localDay(),
) {
  const target = s.p.totalTarget || 0;
  if (!target) return "";
  const plan = pace({
    total,
    target,
    deadline: s.p.deadline,
    today: day,
    writtenToday: today,
  });
  const head = t("Manuscript {n} of {target} words", { n: total, target });
  if (!plan) return head;
  if (!plan.remaining) return head + " · " + t("target reached");
  if (plan.overdue) return head + " · " + t("deadline passed");
  if (!Number.isFinite(plan.perDay))
    return head + " · " + t("{n} to go", { n: plan.remaining });
  return (
    head +
    " · " +
    plural(
      plan.days,
      {
        one: "about {words} words a day for {n} day",
        other: "about {words} words a day for {n} days",
      },
      { words: plan.perDay },
    )
  );
}
/** Goals belong to the people who write. */
export const GoalMeter = (props: Parameters<typeof Meter>[0]) =>
  props.s.user.role === "viewer" ? null : <Meter {...props} />;

/** Daily goal, session and scene progress below the editor. */
function Meter({
  s,
  scene,
  words,
}: {
  s: Studio;
  scene: Scene;
  words: number;
}) {
  const { today, session, total, day } = useActivity(s);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const goal = s.p.goal || 0,
    target = scene.target || 0;
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector("input")?.focus();
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  const plan = paceText(s, total, today, day);
  const summary = [
    goal
      ? t("{n} of {goal} words today", { n: today, goal })
      : t("{n} words today", { n: signed(today) }),
    t("{n} this session", { n: signed(session) }),
    target ? t("scene {n} of {target}", { n: words, target }) : "",
    plan,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <div
      className="goals"
      ref={box}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open && !composing(e)) {
          e.stopPropagation();
          setOpen(false);
          box.current?.querySelector("button")?.focus();
        }
      }}
    >
      {goal > 0 && (
        <progress
          aria-label={t("Daily word goal progress")}
          max={goal}
          value={Math.max(0, Math.min(goal, today))}
          title={summary}
          onClick={() => setOpen(!open)}
        />
      )}
      <button
        className="goal-meter"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-describedby={id + "-summary"}
        title={summary}
        onClick={() => setOpen(!open)}
      >
        {/* The visible text is the button's name, so voice control users can
            say what they see. The summary describes it in words. */}
        {!goal && <Target aria-hidden="true" />}
        <span>
          {t("{n} today", {
            n: goal ? number(today) + " / " + number(goal) : signed(today),
          })}
        </span>{" "}
        <small>{t("{n} session", { n: signed(session) })}</small>
        <span className="sr-only">{t(", writing goals")}</span>
      </button>
      <span id={id + "-summary"} hidden>
        {summary}
      </span>
      {target > 0 && (
        <progress
          className="scene-goal"
          aria-label={t("Scene word target progress: {n} of {target}", {
            n: words,
            target,
          })}
          max={target}
          value={Math.min(target, words)}
          title={t("Scene {n}%", {
            n: Math.round(share(words, target) * 100),
          })}
          onClick={() => setOpen(!open)}
        />
      )}
      {open && (
        <div
          className="goal-popover"
          role="dialog"
          aria-label={t("Writing goals")}
        >
          <div className="flow">
            <strong>{t("Writing goals")}</strong>
            <div className="grow" />
            <button
              title={t("Close goals")}
              aria-label={t("Close goals")}
              onClick={() => setOpen(false)}
            >
              <X />
            </button>
          </div>
          <p>
            {goal
              ? t("{n} of {goal} words today", { n: today, goal })
              : t("{n} net words today", { n: signed(today) })}{" "}
            · {t("{n} this session", { n: signed(session) })}
          </p>
          {target > 0 && (
            <p>
              {t("This scene: {n} of {target} words", { n: words, target })}
            </p>
          )}
          <small>
            {plural(Math.floor((Date.now() - started) / 60000), {
              one: "{n} minute since opening",
              other: "{n} minutes since opening",
            })}{" "}
            ·{" "}
            {t("{n} net words/min", {
              n: Math.round(
                session / Math.max(1, (Date.now() - started) / 60000),
              ),
            })}
          </small>
          {plan && <p>{plan}</p>}
          <GoalFields s={s} scene={scene} />
          <Suspense fallback={null}>
            <SprintStart s={s} close={() => setOpen(false)} />
          </Suspense>
          <small>
            {t("Daily totals follow your own date and count net words saved.")}
          </small>
        </div>
      )}
    </div>
  );
}

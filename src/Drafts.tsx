import { useEffect, useId, useMemo, useRef, useState } from "react";
import { id, outline, type Scene } from "../shared/model";
import { separateNotes } from "../shared/noteParts";
import { sceneNotes, sceneText } from "../shared/text";
import { day } from "./dates";
import { ownText } from "./direction";
import { safeBody } from "./manuscript";
import { today, type Studio } from "./store";
import { assemble, compareVersions } from "./tracked";
import { notify } from "./ui";
import "./desk.css";
import { plural, t } from "./i18n";

const page = 100;
type Body = Pick<Scene, "body" | "html">;
/** Titles of drafts that nobody typed. They are saved in English. */
// i18n
const given = [
  "Before review",
  "Rejected edits",
  "Before switching drafts",
  "Changed at the same time",
  "Co-writing, not published",
  "Before co-writing",
  "Before AI revision",
  "Before backup recovery",
];

/** Tracked changes and alternative drafts of the current scene. */
export function Drafts({ s }: { s: Studio }) {
  const scene = s.row.scene,
    tracking = scene.tracking;
  const [name, type] = useState("");
  const find = (p: Parameters<typeof outline>[0]) =>
    outline(p).find((r) => r.scene.id === scene.id)!.scene;
  const edit = (fn: (scene: Scene) => void) => s.update((p) => fn(find(p)));
  // Of the scene as it is when somebody decides, with the last words typed.
  const copy = (title: string, { body, html }: Body) => ({
    id: id(),
    title,
    body,
    html,
  });
  return (
    <div className="stack">
      <h3>{scene.title || t("Current scene")}</h3>
      {tracking ? (
        <>
          <small>
            {t(
              "Tracking since {date} · started by {author}. Decide on changes one by one, on a selection or on the entire scene.",
              { date: day(tracking.date), author: tracking.author },
            )}
          </small>
          <Changes s={s} scene={scene} find={find} />
          <button
            onClick={() =>
              s.undoable(t("Changes accepted"), (p) => {
                const x = find(p);
                (x.drafts ??= []).push(copy("Before review", tracking));
                delete x.tracking;
              })
            }
          >
            {t("Accept changes")}
          </button>
          <button
            onClick={() =>
              s.undoable(t("Changes rejected"), (p) => {
                const x = find(p);
                (x.drafts ??= []).push(copy("Rejected edits", x));
                x.body = tracking.body;
                x.html = tracking.html;
                delete x.tracking;
              })
            }
          >
            {t("Reject changes")}
          </button>
        </>
      ) : (
        <button
          onClick={() => {
            edit(
              (x) =>
                (x.tracking = {
                  author: s.user.name,
                  date: today(),
                  html: x.html,
                  body: x.body,
                }),
            );
            s.show("");
          }}
        >
          {t("Track changes")}
        </button>
      )}
      <label>
        {t("Draft name")}
        <input value={name} onChange={(e) => type(e.target.value)} />
      </label>
      <button
        disabled={!name.trim()}
        onClick={() => {
          edit((x) => (x.drafts ??= []).push(copy(name, x)));
          type("");
        }}
      >
        {t("Save alternative draft")}
      </button>
      {scene.drafts?.map((d) => (
        <details key={d.id}>
          <summary>{given.includes(d.title) ? t(d.title) : d.title}</summary>
          <p className="preserve" {...ownText(s.p)}>
            {sceneText(d)}
          </p>
          {sceneNotes(d).length > 0 && (
            <ol
              className="draft-notes"
              aria-label={t("Footnotes")}
              {...ownText(s.p)}
            >
              {sceneNotes(d).map((note) => (
                <li key={note.id}>{note.text}</li>
              ))}
            </ol>
          )}
          <button
            onClick={() =>
              edit((x) => {
                x.drafts!.push(copy("Before switching drafts", x));
                x.body = d.body;
                x.html = d.html;
              })
            }
          >
            {t("Use draft")}
          </button>
          <button
            className="danger"
            onClick={() =>
              s.undoable(t("Draft deleted"), (p) => {
                const x = find(p);
                x.drafts = x.drafts!.filter((y) => y.id !== d.id);
              })
            }
          >
            {t("Delete draft")}
          </button>
        </details>
      ))}
    </div>
  );
}

function Changes({
  s,
  scene,
  find,
}: {
  s: Studio;
  scene: Scene;
  find: (p: Parameters<typeof outline>[0]) => Scene;
}) {
  const before = scene.tracking!,
    { body, html } = scene;
  // A scene tracked as Markdown becomes HTML with its first edit.
  const rich = html || before.html;
  const { changes, segments, nodes } = useMemo(
    () =>
      compareVersions(
        rich && !before.html ? safeBody(before) : before.body,
        rich && !html ? safeBody({ body, html }) : body,
        { html: rich },
      ),
    [before, body, html, rich],
  );
  const [shown, show] = useState(page);
  // A decision numbers the changes again, so the selection starts over.
  const [selection, select] = useState({ nodes, picked: new Set<number>() });
  const picked =
    selection.nodes === nodes ? selection.picked : new Set<number>();
  const name = useId();
  // After a decision, the keyboard goes on with the change that follows.
  const root = useRef<HTMLDivElement>(null);
  const next = useRef<{ at: number; button: string } | null>(null);
  useEffect(() => {
    const to = next.current;
    next.current = null;
    if (!to || !root.current) return;
    const items = root.current.querySelectorAll(".tracked-changes > li");
    const item = items[Math.min(to.at, items.length - 1)];
    (
      item?.querySelector<HTMLElement>(`[data-decide="${to.button}"]`) ??
      root.current
    ).focus();
  }, [nodes]);
  function decide(some: Set<number>, accept: boolean) {
    s.flushEdits();
    const now = find(s.latest.current);
    if (now.body !== body || now.tracking?.body !== before.body)
      return notify(t("The scene changed. Review the changes again."), {
        tone: "error",
      });
    next.current = {
      at: Math.min(...some),
      button: accept ? "accept" : "reject",
    };
    // Text that moved can be in both versions, with its footnotes.
    const result = separateNotes(
      accept
        ? assemble(nodes, (i) => some.has(i), false)
        : assemble(nodes, (i) => !some.has(i), true),
    );
    const notice = accept
      ? plural(some.size, {
          one: "Change accepted",
          other: "{n} changes accepted",
        })
      : plural(some.size, {
          one: "Change rejected",
          other: "{n} changes rejected",
        });
    s.undoable(notice, (p) => {
      const x = find(p);
      Object.assign(accept ? x.tracking! : x, { body: result, html: rich });
    });
  }
  function toggle(i: number) {
    const next = new Set(picked);
    if (!next.delete(i)) next.add(i);
    select({ nodes, picked: next });
  }
  if (!changes.length)
    return (
      <div ref={root} tabIndex={-1}>
        {t("No changes to review.")}
      </div>
    );
  return (
    <div ref={root} className="stack" tabIndex={-1}>
      <div className="flow tracked-actions">
        <label>
          <input
            type="checkbox"
            checked={picked.size === changes.length}
            ref={(box) => {
              if (box)
                box.indeterminate =
                  picked.size > 0 && picked.size < changes.length;
            }}
            onChange={(e) =>
              select({
                nodes,
                picked: new Set(e.target.checked ? changes.keys() : []),
              })
            }
          />
          {plural(changes.length, {
            one: "Select all {n} change",
            other: "Select all {n} changes",
          })}
        </label>
        <button disabled={!picked.size} onClick={() => decide(picked, true)}>
          {t("Accept selected ({n})", { n: picked.size })}
        </button>
        <button disabled={!picked.size} onClick={() => decide(picked, false)}>
          {t("Reject selected ({n})", { n: picked.size })}
        </button>
      </div>
      <ol className="tracked-changes">
        {changes.slice(0, shown).map((c, i) => (
          <li key={i}>
            <label>
              <input
                type="checkbox"
                checked={picked.has(i)}
                onChange={() => toggle(i)}
              />
              <span id={name + "what" + i}>{c.label}</span>
            </label>
            <p id={name + "text" + i}>
              {c.lead.trimStart()}
              {!c.look && c.before && <del>{c.before}</del>}
              {c.after && <ins>{c.after}</ins>}
              {c.tail}
            </p>
            <div className="flow">
              {[true, false].map((accept) => (
                <button
                  key={String(accept)}
                  data-decide={accept ? "accept" : "reject"}
                  aria-describedby={name + "what" + i + " " + name + "text" + i}
                  onClick={() => decide(new Set([i]), accept)}
                >
                  {accept ? t("Accept edit") : t("Reject edit")}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ol>
      {changes.length > shown && (
        <button onClick={() => show(shown + page)}>
          {t("Show more changes ({n} left)", { n: changes.length - shown })}
        </button>
      )}
      <p className="preserve tracked-text">
        {segments.map((x, i) =>
          x.kind === "removed" ? (
            <del key={i}>{x.text}</del>
          ) : x.kind === "same" ? (
            x.text
          ) : (
            <ins key={i}>{x.text}</ins>
          ),
        )}
      </p>
    </div>
  );
}

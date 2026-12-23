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

const page = 100;
type Body = Pick<Scene, "body" | "html">;

/** Tracked changes and alternative drafts of the current scene. */
export function Drafts({ s }: { s: Studio }) {
  const scene = s.row.scene,
    t = scene.tracking;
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
      <h3>{scene.title || "Current scene"}</h3>
      {t ? (
        <>
          <small>
            Tracking since {day(t.date)} · started by {t.author}. Decide on
            changes one by one, on a selection or on the entire scene.
          </small>
          <Changes s={s} scene={scene} find={find} />
          <button
            onClick={() =>
              s.undoable("Changes accepted", (p) => {
                const x = find(p);
                (x.drafts ??= []).push(copy("Before review", t));
                delete x.tracking;
              })
            }
          >
            Accept changes
          </button>
          <button
            onClick={() =>
              s.undoable("Changes rejected", (p) => {
                const x = find(p);
                (x.drafts ??= []).push(copy("Rejected edits", x));
                x.body = t.body;
                x.html = t.html;
                delete x.tracking;
              })
            }
          >
            Reject changes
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
          Track changes
        </button>
      )}
      <label>
        Draft name
        <input value={name} onChange={(e) => type(e.target.value)} />
      </label>
      <button
        disabled={!name.trim()}
        onClick={() => {
          edit((x) => (x.drafts ??= []).push(copy(name, x)));
          type("");
        }}
      >
        Save alternative draft
      </button>
      {scene.drafts?.map((d) => (
        <details key={d.id}>
          <summary>{d.title}</summary>
          <p className="preserve" {...ownText(s.p)}>
            {sceneText(d)}
          </p>
          {sceneNotes(d).length > 0 && (
            <ol
              className="draft-notes"
              aria-label="Footnotes"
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
            Use draft
          </button>
          <button
            className="danger"
            onClick={() =>
              s.undoable("Draft deleted", (p) => {
                const x = find(p);
                x.drafts = x.drafts!.filter((y) => y.id !== d.id);
              })
            }
          >
            Delete draft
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
      return notify("The scene changed. Review the changes again.", {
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
    const what =
      some.size === 1 ? "Change " : some.size.toLocaleString() + " changes ";
    s.undoable(what + (accept ? "accepted" : "rejected"), (p) => {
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
        No changes to review.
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
          Select all {changes.length.toLocaleString()}{" "}
          {changes.length === 1 ? "change" : "changes"}
        </label>
        <button disabled={!picked.size} onClick={() => decide(picked, true)}>
          Accept selected ({picked.size})
        </button>
        <button disabled={!picked.size} onClick={() => decide(picked, false)}>
          Reject selected ({picked.size})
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
                  {accept ? "Accept edit" : "Reject edit"}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ol>
      {changes.length > shown && (
        <button onClick={() => show(shown + page)}>
          Show more changes ({(changes.length - shown).toLocaleString()} left)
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

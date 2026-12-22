import "./editor.css";
import { useMemo, useState } from "react";
import { id, outline, type Scene } from "../shared/model";
import { sceneText } from "../shared/text";
import { safeBody } from "./manuscript";
import type { Studio } from "./store";
import { assemble, compareVersions } from "./tracked";
import { notify } from "./ui";

const page = 100;

/** Tracked changes and alternative drafts of the current scene. */
export function Drafts({ s }: { s: Studio }) {
  const scene = s.row.scene,
    t = scene.tracking;
  const [name, type] = useState("");
  const find = (p: Parameters<typeof outline>[0]) =>
    outline(p).find((r) => r.scene.id === scene.id)!.scene;
  const edit = (fn: (scene: Scene) => void) => s.update((p) => fn(find(p)));
  const copy = (title: string) => ({
    id: id(),
    title,
    body: scene.body,
    html: scene.html,
  });
  return (
    <div className="stack">
      <h3>{scene.title || "Current scene"}</h3>
      {t ? (
        <>
          <small>
            Tracking since {t.date} · started by {t.author}. Decide on changes
            one by one, on a selection or on the entire scene.
          </small>
          <Changes s={s} scene={scene} find={find} />
          <button
            onClick={() =>
              s.undoable("Changes accepted", (p) => {
                const x = find(p);
                (x.drafts ??= []).push({
                  ...copy("Before review"),
                  body: t.body,
                  html: t.html,
                });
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
                (x.drafts ??= []).push(copy("Rejected edits"));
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
                  date: new Date().toISOString().slice(0, 10),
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
          edit((x) => (x.drafts ??= []).push(copy(name)));
          type("");
        }}
      >
        Save alternative draft
      </button>
      {scene.drafts?.map((d) => (
        <details key={d.id}>
          <summary>{d.title}</summary>
          <p className="preserve">{sceneText(d)}</p>
          <button
            onClick={() =>
              edit((x) => {
                x.drafts!.push(copy("Before switching drafts"));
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
  function decide(some: Set<number>, accept: boolean) {
    const result = accept
      ? assemble(nodes, (i) => some.has(i), false)
      : assemble(nodes, (i) => !some.has(i), true);
    const what =
      some.size === 1 ? "Change " : some.size.toLocaleString() + " changes ";
    s.undoable(what + (accept ? "accepted" : "rejected"), (p) => {
      const x = find(p);
      if (x.body !== body || x.tracking?.body !== before.body) {
        notify("The scene changed. Review the changes again.", {
          tone: "error",
        });
        return;
      }
      Object.assign(accept ? x.tracking : x, { body: result, html: rich });
    });
  }
  function toggle(i: number) {
    const next = new Set(picked);
    if (!next.delete(i)) next.add(i);
    select({ nodes, picked: next });
  }
  if (!changes.length) return <p>No changes to review.</p>;
  return (
    <>
      <div className="flow">
        <label>
          <input
            type="checkbox"
            checked={picked.size === changes.length}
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
              {c.label}
            </label>
            <p>
              {c.lead}
              {!c.look && c.before && <del>{c.before}</del>}
              {c.after && <ins>{c.after}</ins>}
              {c.tail}
            </p>
            <div className="flow">
              <button onClick={() => decide(new Set([i]), true)}>
                Accept edit
              </button>
              <button onClick={() => decide(new Set([i]), false)}>
                Reject edit
              </button>
            </div>
          </li>
        ))}
      </ol>
      {changes.length > shown && (
        <button onClick={() => show(shown + page)}>
          Show more changes ({(changes.length - shown).toLocaleString()} left)
        </button>
      )}
      <p className="preserve">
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
    </>
  );
}

import { ownText } from "./direction";
import { useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import type { Studio } from "./store";
import { id, outline } from "../shared/model";
import { ask, sceneLabel, sceneTitle } from "./ui";
import { payoffStatus, threadNames } from "./scenes";
import { T, t } from "./i18n";

export function Threads({ s }: { s: Studio }) {
  const { p, rows, update } = s;
  const viewer = s.user.role === "viewer";
  const threads = [
    ...new Set(rows.flatMap((r) => threadNames(r.scene.threads))),
  ];
  const [draft, setDraft] = useState("");
  const [draftScene, setDraftScene] = useState(s.row.scene.id);
  const pos = (key: string) => rows.findIndex((r) => r.scene.id === key);
  const options = rows.map((r) => (
    <option key={r.scene.id} value={r.scene.id}>
      {sceneLabel(r)}
    </option>
  ));
  function setThreads(scene: string, fn: (list: string[]) => string[]) {
    update((p) => {
      const r = outline(p).find((r) => r.scene.id === scene);
      if (r) r.scene.threads = fn(threadNames(r.scene.threads)).join(", ");
    });
  }
  async function rename(from: string, input: HTMLInputElement) {
    const next = input.value.replace(/[,\n]/g, " ").trim();
    input.value = from;
    if (!next || next === from) return;
    const merging = threads.includes(next);
    if (
      merging &&
      !(await ask({
        title: t("Merge plot threads?"),
        body: t(
          "All scenes in “{from}” will move to the existing thread “{to}”.",
          { from, to: next },
        ),
        confirm: t("Merge threads"),
        danger: true,
      }))
    )
      return;
    s.undoable(merging ? t("Threads merged") : t("Thread renamed"), (p) => {
      for (const r of outline(p))
        if (threadNames(r.scene.threads).includes(from))
          r.scene.threads = [
            ...new Set(
              threadNames(r.scene.threads).map((x) => (x === from ? next : x)),
            ),
          ].join(", ");
    });
  }
  const dot = (i: number) =>
    rows.length < 2 ? 50 : (i * 100) / (rows.length - 1);
  return (
    <div className="threads stack">
      <p className="hint-text">
        <T
          text="A <1>plot thread</1> follows a storyline across many scenes. A <2>setup and payoff</2> tracks a single promise to the reader, from the scene that plants it to the one that pays it off."
          parts={{ 1: <strong />, 2: <strong /> }}
        />
      </p>
      <section className="stack">
        <h2>{t("Plot threads")}</h2>
        {!threads.length && (
          <div className="empty-state">
            <h3>{t("No plot threads yet")}</h3>
            <p>
              {t(
                "Name a storyline and the scene where it starts, then add the other scenes it runs through.",
              )}
            </p>
          </div>
        )}
        {threads.map((thread) => {
          const here = rows.filter((r) =>
            threadNames(r.scene.threads).includes(thread),
          );
          return (
            <div key={thread} className="thread-row">
              <input
                className="thread-name"
                aria-label={t("Rename thread {name}", { name: thread })}
                defaultValue={thread}
                disabled={viewer}
                onBlur={(e) => void rename(thread, e.currentTarget)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                  // Don't also activate the button focused by the merge dialog.
                  e.preventDefault();
                  e.currentTarget.blur();
                }}
              />
              <div className="thread-strip" aria-hidden="true">
                {here.map((r) => (
                  <i
                    key={r.scene.id}
                    style={{ left: dot(pos(r.scene.id)) + "%" }}
                    title={sceneLabel(r)}
                  />
                ))}
              </div>
              <div className="flow thread-scenes">
                {here.map((r) => (
                  <span key={r.scene.id} className="chip">
                    <button
                      onClick={() => s.go(r.scene.id)}
                      title={r.scene.summary || undefined}
                    >
                      {sceneLabel(r)} · {t(r.scene.status || "Planned")}
                    </button>
                    <button
                      className="icon"
                      aria-label={t("Remove {name} from {scene}", {
                        name: thread,
                        scene: sceneTitle(r.scene),
                      })}
                      title={t("Remove from this scene")}
                      disabled={viewer}
                      onClick={() =>
                        setThreads(r.scene.id, (l) =>
                          l.filter((x) => x !== thread),
                        )
                      }
                    >
                      <X />
                    </button>
                  </span>
                ))}
                <select
                  aria-label={t("Add {name} to a scene", { name: thread })}
                  value=""
                  disabled={viewer}
                  onChange={(e) =>
                    e.target.value &&
                    setThreads(e.target.value, (l) => [...l, thread])
                  }
                >
                  <option value="">{t("Add to scene…")}</option>
                  {rows
                    .filter(
                      (r) => !threadNames(r.scene.threads).includes(thread),
                    )
                    .map((r) => (
                      <option key={r.scene.id} value={r.scene.id}>
                        {sceneLabel(r)}
                      </option>
                    ))}
                </select>
              </div>
            </div>
          );
        })}
        <form
          className="flow"
          onSubmit={(e) => {
            e.preventDefault();
            const name = draft.replace(/[,\n]/g, " ").trim();
            if (!name || !draftScene) return;
            setThreads(draftScene, (l) => [...new Set([...l, name])]);
            setDraft("");
          }}
        >
          <input
            aria-label={t("New thread name")}
            placeholder={t("New thread, e.g. The missing heir")}
            {...ownText(s.p)}
            value={draft}
            disabled={viewer}
            onChange={(e) => setDraft(e.target.value)}
          />
          <select
            aria-label={t("Starts in scene")}
            value={draftScene}
            disabled={viewer}
            onChange={(e) => setDraftScene(e.target.value)}
          >
            {options}
          </select>
          <button className="secondary" disabled={!draft.trim() || viewer}>
            <Plus /> {t("Add thread")}
          </button>
        </form>
      </section>
      <section className="stack">
        <h2>{t("Setups and payoffs")}</h2>
        {!p.promises?.length && (
          <div className="empty-state">
            <h3>{t("Nothing planted yet")}</h3>
            <p>
              {t(
                "Track a promise to the reader, such as a locked door or a prophecy, and make sure it pays off later.",
              )}
            </p>
          </div>
        )}
        {p.promises?.map((promise) => {
          const edit = (fields: object) =>
            update((p) =>
              Object.assign(
                p.promises!.find((x) => x.id === promise.id)!,
                fields,
              ),
            );
          const [state, tone] = payoffStatus(promise, pos, pos(s.row.scene.id));
          return (
            <div key={promise.id} className="promise">
              <input
                aria-label={t("What is being set up?")}
                {...ownText(s.p)}
                value={promise.title}
                placeholder={t("What is being set up?")}
                disabled={viewer}
                onChange={(e) => edit({ title: e.target.value })}
              />
              {(["setup", "due", "payoff"] as const).map((k) => (
                <label key={k} className="inline-label">
                  {k === "setup"
                    ? t("Set up in")
                    : k === "due"
                      ? t("Due by")
                      : t("Paid off in")}
                  <select
                    value={promise[k] || ""}
                    disabled={viewer}
                    onChange={(e) => edit({ [k]: e.target.value })}
                  >
                    <option value="">
                      {k === "due" ? t("No deadline") : t("Not yet")}
                    </option>
                    {options}
                  </select>
                </label>
              ))}
              <span className={"badge " + tone}>{t(state)}</span>
              <button
                className="icon danger"
                aria-label={t("Delete setup {name}", { name: promise.title })}
                title={t("Delete")}
                disabled={viewer}
                onClick={() =>
                  s.undoable(t("Setup deleted"), (p) => {
                    p.promises = p.promises?.filter((x) => x.id !== promise.id);
                  })
                }
              >
                <Trash2 />
              </button>
            </div>
          );
        })}
        <button
          className="secondary self-start"
          disabled={viewer}
          onClick={() =>
            update((p) =>
              (p.promises ??= []).push({
                id: id(),
                title: "",
                setup: s.row.scene.id,
                payoff: "",
              }),
            )
          }
        >
          <Plus /> {t("Add setup")}
        </button>
      </section>
    </div>
  );
}

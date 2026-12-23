import { useState } from "react";
import { outline } from "../shared/model";
import { sceneText } from "../shared/text";
import type { Draft } from "./orchard";
import { api, book, download, type Snapshot } from "./store";
import { exactly } from "./dates";
import { t } from "./i18n";

function CompareDraft({
  draft,
  snapshot,
}: {
  draft: Draft;
  snapshot: Snapshot;
}) {
  const before = new Map(
    outline(snapshot.project).map(({ scene }) => [scene.id, scene]),
  );
  const after = new Map(
    outline(draft.project).map(({ scene }) => [scene.id, scene]),
  );
  const ids = Array.from(new Set([...before.keys(), ...after.keys()])).filter(
    (k) =>
      before.get(k)?.body !== after.get(k)?.body ||
      before.get(k)?.title !== after.get(k)?.title,
  );
  const [chosen, select] = useState(ids[0]);
  return (
    <details>
      <summary>
        {t("Compare scene text · {n} changed", { n: ids.length })}
      </summary>
      {snapshot.project.title !== draft.project.title && (
        <p>
          {snapshot.project.title} → {draft.project.title}
        </p>
      )}
      {ids.length > 0 && (
        <>
          <select
            aria-label={t("Changed scene")}
            value={chosen}
            onChange={(e) => select(e.target.value)}
          >
            {ids.map((k, i) => (
              <option key={k} value={k}>
                {after.get(k)?.title ||
                  before.get(k)?.title ||
                  t("Scene {n}", { n: i + 1 })}
              </option>
            ))}
          </select>
          {[before, after].map((set, i) => {
            const scene = set.get(chosen);
            return (
              <div key={i}>
                <strong>{i ? t("Recovery draft") : t("Saved revision")}</strong>
                <div
                  tabIndex={0}
                  style={{
                    textAlign: "start",
                    whiteSpace: "pre-wrap",
                    overflow: "auto",
                    maxHeight: "20vh",
                    overflowWrap: "anywhere",
                  }}
                >
                  {scene
                    ? sceneText(scene) || t("Empty scene")
                    : t("Scene absent")}
                </div>
              </div>
            );
          })}
        </>
      )}
    </details>
  );
}
export function Recovery({
  draft,
  snapshot,
  done,
}: {
  draft: Draft;
  snapshot: Snapshot;
  done: (data: Snapshot) => void;
}) {
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  async function finish(restore: boolean) {
    wait(true);
    try {
      if (restore)
        await api("project", "PUT", {
          project: draft.project,
          rev: snapshot.rev,
          // not translated: it is saved with the revision
          label: "Restore",
        });
      await window.orchard!.journal(book, { id: draft.id, clear: true });
      done(restore ? await api<Snapshot>("workspace") : snapshot);
    } catch (e: any) {
      fail(t(e));
      wait(false);
    }
  }
  return (
    <main className="login">
      <div className="connection-card">
        <h1>{t("Recover unsaved changes?")}</h1>
        <CompareDraft draft={draft} snapshot={snapshot} />
        <p>
          {draft.project.title} · {exactly(draft.time)}
        </p>
        <p>
          {t("Recovering saves the draft as a new revision.")}{" "}
          {snapshot.rev !== draft.rev &&
            t(
              "The saved project changed since this draft was made. Save a separate copy before deciding.",
            )}
        </p>
        <div className="stack">
          <button
            className="primary"
            disabled={busy}
            onClick={() => finish(true)}
          >
            {t("Recover draft")}
          </button>
          <button
            disabled={busy}
            onClick={() => download(draft.project).catch((e) => fail(t(e)))}
          >
            {t("Save draft as JSON…")}
          </button>
          <button disabled={busy} onClick={() => finish(false)}>
            {t("Discard draft and open saved revision")}
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
      </div>
    </main>
  );
}

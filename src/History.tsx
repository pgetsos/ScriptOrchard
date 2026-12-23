import { Plus } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { outline, type Project } from "../shared/model";
import { restoreWords } from "../shared/recover";
import { exactly } from "./dates";
import { ProjectPreview, replaceNote } from "./ProjectPreview";
import { api, type Snapshot, type Studio } from "./store";
import { useTask } from "./useTask";
import { t } from "./i18n";

/** What the server calls a version. Projects keep these names in English. */
// i18n
const labels = [
  "Autosave",
  "Snapshot",
  "Import",
  "Restore",
  "New project",
  "NovelCrafter import",
  "Comment",
  "Universe",
  "Shared draft",
];

/** Earlier versions of this project. */
export function History({ s }: { s: Studio }) {
  const [history, list] = useState<
    { id: number; created: string; label: string; unreadable?: true }[]
  >([]);
  const [preview, set] = useState<Project>();
  const { busy, error, run } = useTask();
  async function refresh(label?: string) {
    await s.save(label);
    list(await api("history"));
  }
  const load = useEffectEvent(() => void run(() => refresh()));
  useEffect(() => load(), []);
  async function restoreScene(project: Project) {
    const old = outline(project).find(
      (r) => r.scene.id === s.row.scene.id,
    )!.scene;
    await s.save("Snapshot");
    const name = old.title.trim();
    s.undoable(
      name ? t("Restored {name}", { name }) : t("Restored the scene"),
      (p) => restoreWords(p, old),
    );
    await s.save("Snapshot");
    s.show("");
  }
  return (
    <div className="stack">
      {error && <p role="alert">{error}</p>}
      {preview ? (
        <ProjectPreview
          s={s}
          project={preview}
          back={() => set(undefined)}
          before={
            outline(preview).some((r) => r.scene.id === s.row.scene.id) && (
              <button
                disabled={busy}
                onClick={() => run(() => restoreScene(preview))}
              >
                {t("Restore current scene only")}
              </button>
            )
          }
        >
          <p>{t(replaceNote)}</p>
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await s.save();
                s.replace(preview, "Restore");
              })
            }
          >
            {t("Restore project")}
          </button>
        </ProjectPreview>
      ) : (
        <>
          <button
            disabled={busy}
            onClick={() => run(() => refresh("Snapshot"))}
          >
            <Plus />
            {t("Keep a snapshot")}
          </button>
          {history.map((h) => (
            <button
              key={h.id}
              disabled={busy || h.unreadable}
              onClick={() =>
                run(async () => {
                  try {
                    set((await api<Snapshot>("history/" + h.id)).project);
                  } catch (e: any) {
                    if (e.status !== 404) throw e;
                    list(await api("history"));
                    throw Error(
                      "This version is damaged and can't be opened. Choose another one.",
                    );
                  }
                })
              }
            >
              #{h.id} · {labels.includes(h.label) ? t(h.label) : h.label}{" "}
              <small>
                {exactly(h.created)}
                {h.unreadable && " · " + t("Damaged, can't be opened")}
              </small>
            </button>
          ))}
        </>
      )}
    </div>
  );
}

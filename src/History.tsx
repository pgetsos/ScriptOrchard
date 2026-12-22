import { Plus } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { outline, type Project } from "../shared/model";
import { ProjectPreview, replaceNote } from "./ProjectPreview";
import { api, type Snapshot, type Studio } from "./store";
import { useTask } from "./useTask";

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
    s.update((p) => {
      const dest = outline(p).find((r) => r.scene.id === old.id);
      if (!dest) throw Error("The scene was removed.");
      dest.chapter.scenes[dest.si] = structuredClone(old);
    });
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
                Restore current scene only
              </button>
            )
          }
        >
          <p>{replaceNote}</p>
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
            Restore project
          </button>
        </ProjectPreview>
      ) : (
        <>
          <button
            disabled={busy}
            onClick={() => run(() => refresh("Snapshot"))}
          >
            <Plus />
            Keep a snapshot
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
              #{h.id} · {h.label}{" "}
              <small>
                {new Date(h.created).toLocaleString()}
                {h.unreadable && " · Damaged, can't be opened"}
              </small>
            </button>
          ))}
        </>
      )}
    </div>
  );
}

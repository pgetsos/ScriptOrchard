import { useEffect, useState } from "react";
import { bytes, day, Outcome, Switch, useTask } from "./hosting";
import { book } from "./store";
import { ask, Group } from "./ui";

type Unused = {
  id: string;
  title: string;
  mime: string;
  size: number;
  since: number;
  removal: number;
};
type Usage = {
  quota: number | null;
  used: number;
  files: number;
  unused: Unused[];
};
type Project = { id: string; title: string };

/** The server takes this many at once. */
const most = 1000;
/** More rows than this help nobody. */
const shown = 100;

/** A request about any project of the server, not only the open one. */
async function request<T>(
  project: string,
  path: string,
  method = "GET",
  data?: unknown,
): Promise<T> {
  const r = await fetch("/api/" + path, {
    method,
    headers: {
      "X-Writer": "1",
      "X-Project": project,
      "Content-Type": "application/json",
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const reply = await r.json().catch(() => ({}));
  if (!r.ok)
    throw Error(reply.error || "The server did not answer. Try again.");
  return reply;
}

/** Images and recordings of a project, with those nothing uses any more. */
export function MediaLibrary({
  projects,
  changed,
}: {
  projects: Project[];
  changed: () => Promise<void>;
}) {
  const [project, choose] = useState(
      projects.some((x) => x.id === book) ? book : (projects[0]?.id ?? ""),
    ),
    [usage, set] = useState<Usage>(),
    [picked, pick] = useState<Set<string>>(new Set()),
    [problem, fail] = useState("");
  const task = useTask();
  useEffect(() => {
    let current = true;
    set(undefined);
    fail("");
    pick(new Set());
    request<Usage>(project, "media-usage").then(
      (next) => current && set(next),
      (e) => current && fail(e.message),
    );
    return () => {
      current = false;
    };
  }, [project]);
  const unused = usage?.unused ?? [];
  const chosen = unused.filter((x) => picked.has(x.id));
  const size = (list: Unused[]) =>
    bytes(list.reduce((sum, x) => sum + x.size, 0));
  async function remove() {
    const list = chosen;
    if (
      !(await ask({
        title:
          list.length === 1
            ? `Remove ${list[0].title}?`
            : `Remove ${list.length} files?`,
        body: `This frees ${size(list)}. The files are gone for good, except in backups. A file that has come back into use since stays.`,
        confirm: list.length === 1 ? "Remove file" : "Remove files",
        danger: true,
      }))
    )
      return;
    await task.run(async () => {
      let removed = 0;
      for (let i = 0; i < list.length; i += most)
        removed += (
          await request<{ removed: string[] }>(project, "media", "DELETE", {
            ids: list.slice(i, i + most).map((x) => x.id),
          })
        ).removed.length;
      set(await request<Usage>(project, "media-usage"));
      pick(new Set());
      void changed();
      const kept = list.length - removed;
      return kept
        ? `Removed ${removed} of ${list.length} files. The others are in use again.`
        : removed === 1
          ? "Removed 1 file."
          : `Removed ${removed} files.`;
    });
  }
  return (
    <Group
      title="Media library"
      name="media"
      hint="Images and recordings that no scene, entry, saved version or draft uses. They are removed by themselves 30 days after their last use."
    >
      {projects.length > 1 && (
        <label>
          Project
          <select
            value={project}
            disabled={task.busy}
            onChange={(e) => choose(e.target.value)}
          >
            {projects.map((x) => (
              <option key={x.id} value={x.id}>
                {x.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {!usage && !problem && <small>Checking which files are in use…</small>}
      {problem && <p role="alert">{problem}</p>}
      {usage && (
        <p>
          {usage.quota
            ? `Number of files: ${usage.files.toLocaleString()}. Size: ${bytes(usage.used)} of ${bytes(usage.quota)}.`
            : `Number of files: ${usage.files.toLocaleString()}. Size: ${bytes(usage.used)}.`}
        </p>
      )}
      {usage &&
        (unused.length ? (
          <fieldset className="media-files" disabled={task.busy}>
            <legend>
              {unused.length === 1
                ? `1 unused file, ${size(unused)}`
                : `${unused.length} unused files, ${size(unused)}`}
            </legend>
            {unused.slice(0, shown).map((x) => (
              <Switch
                key={x.id}
                title={x.title}
                note={`${bytes(x.size)} · unused since ${day(x.since)} · will be removed on ${day(x.removal)}`}
                checked={picked.has(x.id)}
                change={(on) => {
                  const next = new Set(picked);
                  if (on) next.add(x.id);
                  else next.delete(x.id);
                  pick(next);
                }}
              >
                {x.mime.startsWith("image/") ? (
                  <img
                    alt=""
                    loading="lazy"
                    src={`/api/media/${encodeURIComponent(x.id)}?book=${encodeURIComponent(project)}`}
                  />
                ) : (
                  <span className="sound" aria-hidden="true">
                    ♪
                  </span>
                )}
              </Switch>
            ))}
            {unused.length > shown && (
              <small>
                {`The first ${shown} are listed. Select all includes the others.`}
              </small>
            )}
            <div className="row">
              <button
                type="button"
                onClick={() =>
                  pick(
                    chosen.length === unused.length
                      ? new Set()
                      : new Set(unused.map((x) => x.id)),
                  )
                }
              >
                {chosen.length === unused.length ? "Select none" : "Select all"}
              </button>
              <button
                type="button"
                disabled={!chosen.length}
                onClick={() => void remove()}
              >
                {chosen.length
                  ? `Remove selected (${size(chosen)})…`
                  : "Remove selected…"}
              </button>
            </div>
          </fieldset>
        ) : (
          <p>Every file is in use.</p>
        ))}
      <Outcome task={task} />
    </Group>
  );
}

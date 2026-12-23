import { useEffect, useState } from "react";
import { bytes, day, Outcome, Switch, useTask } from "./hosting";
import { book } from "./store";
import { ask, Group } from "./ui";
import { plural, t } from "./i18n";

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

/** What the server calls a file that came without a name. */
// i18n
const unnamed = ["Image", "Recording", "Cover", "Portrait"];
const nameOf = (title: string) => (unnamed.includes(title) ? t(title) : title);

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
      (e) => current && fail(t(e)),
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
            ? t("Remove {name}?", { name: nameOf(list[0].title) })
            : plural(list.length, {
                one: "Remove {n} file?",
                other: "Remove {n} files?",
              }),
        body: t(
          "This frees {size}. The files are gone for good, except in backups. A file that has come back into use since stays.",
          { size: size(list) },
        ),
        confirm: list.length === 1 ? t("Remove file") : t("Remove files"),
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
        ? t("Removed {removed} of {all} files. The others are in use again.", {
            removed,
            all: list.length,
          })
        : plural(removed, {
            one: "Removed {n} file.",
            other: "Removed {n} files.",
          });
    });
  }
  return (
    <Group
      title={t("Media library")}
      name="media"
      hint={t(
        "Images and recordings that no scene, entry, saved version or draft uses. They are removed by themselves 30 days after their last use.",
      )}
    >
      {projects.length > 1 && (
        <label>
          {t("Project")}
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
      {!usage && !problem && (
        <small>{t("Checking which files are in use…")}</small>
      )}
      {problem && <p role="alert">{problem}</p>}
      {usage && (
        <p>
          {usage.quota
            ? t("Number of files: {n}. Size: {used} of {most}.", {
                n: usage.files,
                used: bytes(usage.used),
                most: bytes(usage.quota),
              })
            : t("Number of files: {n}. Size: {used}.", {
                n: usage.files,
                used: bytes(usage.used),
              })}
        </p>
      )}
      {usage &&
        (unused.length ? (
          <fieldset className="media-files" disabled={task.busy}>
            <legend>
              {plural(
                unused.length,
                {
                  one: "{n} unused file, {size}",
                  other: "{n} unused files, {size}",
                },
                { size: size(unused) },
              )}
            </legend>
            {unused.slice(0, shown).map((x) => (
              <Switch
                key={x.id}
                title={nameOf(x.title)}
                note={t(
                  "{size} · unused since {day} · will be removed on {end}",
                  {
                    size: bytes(x.size),
                    day: day(x.since),
                    end: day(x.removal),
                  },
                )}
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
                {t(
                  "The first {n} are listed. Select all includes the others.",
                  { n: shown },
                )}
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
                {chosen.length === unused.length
                  ? t("Select none")
                  : t("Select all")}
              </button>
              <button
                type="button"
                disabled={!chosen.length}
                onClick={() => void remove()}
              >
                {chosen.length
                  ? t("Remove selected ({size})…", { size: size(chosen) })
                  : t("Remove selected…")}
              </button>
            </div>
          </fieldset>
        ) : (
          <p>{t("Every file is in use.")}</p>
        ))}
      <Outcome task={task} />
    </Group>
  );
}

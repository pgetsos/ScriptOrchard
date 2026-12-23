import policy from "../packaging/standalone/policy.json";
import { Fragment, useEffect, useRef, useState } from "react";
import {
  addProject,
  changedParts,
  gamesClash,
  takeOut,
  type Added,
} from "../shared/addProject";
import {
  headingChoices,
  isEmpty,
  kinds,
  leftWords,
  movedWords,
  type HeadingChoice,
} from "../shared/imports";
import { encodings, type Encoding } from "../shared/encodings";
import type { Project } from "../shared/model";

import { desktopFile } from "./desktopMenu";
import {
  openFile,
  storePictures,
  type Choices,
  type Opened,
} from "./importing";
import { saveAndLeave } from "./leaving";
import { lostText } from "./fileNotices";
import { actName, chapterName } from "./partNames";
import { Compare } from "./Planning";
import { itemsText } from "./mediaNames";
import { replaceNote } from "./ProjectPreview";
import { projectAddress } from "./route";
import { api, type Snapshot, type Studio } from "./store";
import { ask, FilePicker, inOneLine, notify } from "./ui";
import { useTask } from "./useTask";
import { plural, t } from "./i18n";

/** Chooses a file. The dialogue shows what it holds before anything changes. */
export function ImportFile({
  busy,
  error,
  again,
  choose,
}: {
  busy: boolean;
  error: string;
  /** The writer came back from a file, to choose another one. */
  again: boolean;
  choose: (pick: () => Promise<File | undefined>) => void;
}) {
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (again && !busy)
      section.current?.querySelector<HTMLElement>("button, input")?.focus();
  }, [again, busy]);
  return (
    <section className="stack" ref={section}>
      <h3>{t("Import project")}</h3>
      <small>
        {t(
          "Word (.docx), rich text (.rtf), Markdown, plain text, Final Draft (.fdx), Fountain, or a project saved by Script Orchard. A .zip can hold a Scrivener project, a NovelCrafter export or one text file for each chapter. You see what a file holds before anything changes.",
        )}
      </small>
      {error && <p role="alert">{error}</p>}
      {window.orchard ? (
        <button
          className="secondary self-start"
          disabled={busy}
          onClick={() => choose(() => desktopFile())}
        >
          {t("Choose file…")}
        </button>
      ) : (
        <FilePicker
          label={t("Choose file…")}
          accept={policy.extensions.map((x) => "." + x).join(",")}
          disabled={busy}
          onFile={(file) => choose(async () => file)}
        />
      )}
      {busy && <p role="status">{t("Reading the file…")}</p>}
    </section>
  );
}

/** Asks for the passphrase of an encrypted portable project. */
export function UnlockFile({
  file,
  opened,
  cancel,
}: {
  file: File;
  opened: (content: Opened) => void;
  cancel: () => void;
}) {
  const [phrase, secret] = useState("");
  const { busy, error, run } = useTask();
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          const content = await openFile(file, phrase);
          if (content) opened(content);
        });
      }}
    >
      {error && <p role="alert">{error}</p>}
      <label>
        {t("Backup passphrase")}
        <input
          autoFocus
          type="password"
          value={phrase}
          onChange={(e) => secret(e.target.value)}
        />
      </label>
      <button className="primary" disabled={busy}>
        {t("Unlock backup")}
      </button>
      <button type="button" onClick={cancel}>
        {t("Cancel")}
      </button>
    </form>
  );
}

type Place = "new" | "add" | "replace";
/** What the chosen file holds, and where it should go. */
export function ImportPreview({
  s,
  file,
  change,
  back,
}: {
  s: Studio;
  file: Opened;
  /** The same file, read in another way. */
  change: (file: Opened) => void;
  back: () => void;
}) {
  const { project, archive, token, lost, missing } = file;
  const owner = s.user.role === "owner";
  const { busy, error, run } = useTask();
  const reading = useTask();
  const [place, choose] = useState<Place>(owner ? "new" : "add");
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that opened this is gone, so reading goes on here.
  useEffect(() => heading.current?.focus(), []);

  async function create(data: object, link?: string) {
    await saveAndLeave(s);
    const { id } = await api("projects/portable", "POST", data);
    if (link) await window.orchard!.bind(id, link);
    location.assign(projectAddress(id));
  }
  async function add() {
    await s.save();
    const project = await storePictures(file);
    let added: Added | undefined;
    s.update((copy) => {
      added = addProject(copy, project);
    });
    if (!added) return;
    const mine = added,
      { title } = project;
    s.go(mine.scene);
    s.show("");
    await s.save("Import").catch(() => {});
    // The notice stays under Recent messages, so this can come much later.
    async function undo() {
      s.flushEdits();
      const { changed, stay } = changedParts(s.latest.current, mine, t);
      const names = inOneLine([...changed.values()]);
      if (
        changed.size &&
        !(await ask({
          title: t("Move what you added to the trash?"),
          body:
            t(
              "“{title}” is not as you added it: {names} changed since. All of it goes to the trash, where you can recover it. What was not in the file stays in the project.",
              { title, names },
            ) +
            (stay.length
              ? " " +
                t("The trash can’t hold {names}, so that stays too.", {
                  names: inOneLine(stay),
                })
              : ""),
          confirm: t("Move to trash"),
        }))
      )
        return notify(t("“{title}” stays in the project", { title }), { undo });
      const out = (copy: Project) => takeOut(copy, mine);
      if (changed.size)
        s.undoable(t("Moved “{title}” to the trash", { title }), out);
      else s.update(out);
      void s.save("Restore").catch(() => {});
    }
    notify(t("Added “{title}”", { title }), { seconds: 30, undo });
  }
  async function replace() {
    const before = await s.save();
    const project = await storePictures(file),
      { title } = project;
    s.replace(project, "Import");
    const imported = s.save().catch(() => 0);
    async function undo() {
      try {
        if (
          (await s.save()) !== (await imported) &&
          !(await ask({
            title: t("Go back to the project before the import?"),
            body: t(
              "The project changed since you imported “{title}”. Those changes stay in Revision history.",
              { title },
            ),
            confirm: t("Go back"),
          }))
        )
          return notify(t("“{title}” stays", { title }), { undo });
        const old = await api<Snapshot>("history/" + before);
        s.replace(old.project, "Restore");
      } catch (e) {
        notify(t(e as Error), { tone: "error", undo });
      }
    }
    notify(t("Replaced the project with “{title}”", { title }), {
      seconds: 30,
      undo,
    });
  }
  const option = (value: Place, title: string, detail: string) => (
    <label className="import-place">
      <input
        type="radio"
        name="import-place"
        value={value}
        checked={place === value}
        onChange={() => choose(value)}
      />
      <span>
        {title}
        <small>{detail}</small>
      </span>
    </label>
  );
  const open = s.p.title.trim() || t("Untitled project"),
    empty = isEmpty(project),
    // A project saved here may hold settings that are worth keeping.
    nothing = empty && file.kind !== "json" && !archive;
  return (
    <div className="stack import-found">
      {(error || reading.error) && <p role="alert">{error || reading.error}</p>}
      <div>
        <h3 ref={heading} tabIndex={-1}>
          {project.title.trim() || t("Untitled project")}
        </h3>
        <small>
          {[t(kinds[file.kind]), file.name, project.author.trim()]
            .filter(Boolean)
            .join(" · ")}
        </small>
      </div>
      {!!lost.length && (
        <p role="alert" className="import-loss">
          {lostText(lost)}
        </p>
      )}
      {!!missing?.length && (
        <p role="alert" className="import-loss">
          {t(
            "This file names pictures or recordings that are not in it, and the open project doesn’t have them: {items}. You can import it and add them again afterwards.",
            { items: itemsText(missing) },
          )}
        </p>
      )}
      {nothing ? (
        <p role="alert">
          {t("There is no text in this file, so there is nothing to import.")}
        </p>
      ) : empty ? (
        <p>{t("There is no text in this project yet.")}</p>
      ) : (
        <Holds file={file} />
      )}
      <ReadAgain
        file={file}
        busy={busy || reading.busy}
        choose={(how) =>
          reading.run(async () => {
            const next = await file.again?.(how);
            if (next) change(next);
          })
        }
      />
      {archive ? (
        <>
          <p>
            {plural(archive.media.length, {
              one: "Includes {n} media file. Opens as an independent project. The current project stays intact.",
              other:
                "Includes {n} media files. Opens as an independent project. The current project stays intact.",
            })}
          </p>
          <button
            className="primary"
            disabled={busy || !owner}
            onClick={() => run(() => create(archive))}
          >
            {t("Import as new project")}
          </button>
          {token && owner && (
            <>
              <button
                disabled={busy}
                onClick={() => run(() => create(archive, token))}
              >
                {t("Open linked file")}
              </button>
              <small>
                {t(
                  "Work in a new local project. Use File → Save to linked project file to update the original during this session.",
                )}
              </small>
            </>
          )}
          {!owner && (
            <small>{t("Only the workspace owner can create projects.")}</small>
          )}
        </>
      ) : (
        !nothing && (
          <>
            <fieldset className="import-places" disabled={busy}>
              <legend>{t("Where should it go?")}</legend>
              {owner &&
                option(
                  "new",
                  t("Into a new project"),
                  t("The open project stays as it is."),
                )}
              {option(
                "add",
                t("Into “{title}”, at the end", { title: open }),
                t(
                  "Everything that is there stays, with its title page, goals and settings. The title page of the file is not used.",
                ),
              )}
              {option(
                "replace",
                t("In place of “{title}”", { title: open }),
                t(replaceNote),
              )}
            </fieldset>
            {place === "add" && gamesClash(s.p, project) && (
              <p className="import-loss">
                {t(
                  "The dialogue and quests of this file are not added, because the open project has its own.",
                )}
              </p>
            )}
            {place === "replace" && (
              <Compare gameTools={s.gameTools} before={project} after={s.p} />
            )}
            <button
              className="primary"
              disabled={busy || reading.busy}
              onClick={() =>
                run(async () => {
                  if (place === "add") return add();
                  if (place === "replace") return replace();
                  await create({
                    format: "ScriptOrchard/1",
                    project,
                    media: file.media,
                    // The server adds files that the open project has. The
                    // writer has seen which ones are missing.
                    incomplete: true,
                  });
                })
              }
            >
              {t("Import project")}
            </button>
          </>
        )
      )}
      <button disabled={busy} onClick={back}>
        {t("Back")}
      </button>
      {busy && <p role="status">{t("Importing…")}</p>}
    </div>
  );
}

/** What the writer can correct if the file was read in the wrong way. */
function ReadAgain({
  file: { kind, headings, encoding },
  busy,
  choose,
}: {
  file: Opened;
  busy: boolean;
  choose: (how: Choices) => void;
}) {
  if (!headings && !encoding) return;
  return (
    <div className="import-choices">
      {headings && (
        <label>
          {kind === "scrivener" ? t("Largest folders") : t("Largest headings")}
          {/* It stays enabled while the file is read, to keep the focus. */}
          <select
            value={headings}
            aria-disabled={busy}
            onChange={(e) =>
              !busy && choose({ headings: e.target.value as HeadingChoice })
            }
          >
            {Object.entries(headingChoices).map(([value, name]) => (
              <option key={value} value={value}>
                {t(name)}
              </option>
            ))}
          </select>
        </label>
      )}
      {encoding && (
        <label>
          {t("Letters")}
          <select
            value={encoding}
            aria-disabled={busy}
            onChange={(e) =>
              !busy && choose({ encoding: e.target.value as Encoding })
            }
          >
            {Object.entries(encodings).map(([value, name]) => (
              <option key={value} value={value}>
                {t(name)}
              </option>
            ))}
          </select>
          <small>
            {t(
              "This file does not say which letters it uses. Choose others if the text looks wrong.",
            )}
          </small>
        </label>
      )}
    </div>
  );
}

/** Counts, chapters, and what became of everything else in the file. */
function Holds({ file }: { file: Opened }) {
  const { contents, left, moved } = file,
    { entries, snippets, chats } = file.project;
  const { acts, scenes, words, pictures, footnotes, start } = contents;
  const chapters = acts.reduce((n, act) => n + act.chapters.length, 0);
  const named = ({ names }: { names?: string[] }) =>
    names ? ": " + names.join(", ") : "";
  let n = 0;
  return (
    <>
      <p className="import-counts">
        {[
          acts.length > 1 &&
            plural(acts.length, { one: "{n} act", other: "{n} acts" }),
          chapters &&
            plural(chapters, { one: "{n} chapter", other: "{n} chapters" }),
          scenes && plural(scenes, { one: "{n} scene", other: "{n} scenes" }),
          words && plural(words, { one: "{n} word", other: "{n} words" }),
          pictures &&
            plural(pictures, { one: "{n} picture", other: "{n} pictures" }),
          footnotes &&
            plural(footnotes, { one: "{n} footnote", other: "{n} footnotes" }),
          entries.length &&
            plural(entries.length, {
              one: "{n} Codex entry",
              other: "{n} Codex entries",
            }),
          snippets.length &&
            plural(snippets.length, {
              one: "{n} snippet",
              other: "{n} snippets",
            }),
          chats.length &&
            plural(chats.length, { one: "{n} chat", other: "{n} chats" }),
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {start && (
        <p className="import-start">
          <small>{t("Begins with")}</small> {start}
          {start.length > 159 && "…"}
        </p>
      )}
      {!!left.length && (
        <section className="import-loss" aria-labelledby="import-left">
          <h4 id="import-left">{t("Not imported")}</h4>
          <ul>
            {left.map((x) => (
              <li key={x.key}>
                {t({ text: leftWords[x.key], values: { n: x.n } })}
                {named(x)}
              </li>
            ))}
          </ul>
        </section>
      )}
      {!!moved.length && (
        <section aria-labelledby="import-moved">
          <h4 id="import-moved">{t("Also imported")}</h4>
          <ul>
            {moved.map((x) => (
              <li key={x.key}>
                {t({ text: movedWords[x.key], values: { n: x.n } })}
                {named(x)}
              </li>
            ))}
          </ul>
        </section>
      )}
      <details className="import-chapters">
        <summary>{t("Show the chapters")}</summary>
        {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the arrow keys scroll it */}
        <div tabIndex={0} role="region" aria-label={t("Chapters in this file")}>
          {acts.map((act, i) => (
            <Fragment key={i}>
              {(acts.length > 1 || act.title) && <h4>{actName(act, i)}</h4>}
              <ol>
                {act.chapters.map((chapter) => (
                  <li key={++n}>
                    <span>{chapterName(chapter, n)}</span>
                    <small>
                      {plural(chapter.scenes, {
                        one: "{n} scene",
                        other: "{n} scenes",
                      })}
                      {" · "}
                      {plural(chapter.words, {
                        one: "{n} word",
                        other: "{n} words",
                      })}
                    </small>
                  </li>
                ))}
              </ol>
            </Fragment>
          ))}
        </div>
      </details>
    </>
  );
}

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
  inWords,
  isEmpty,
  kinds,
  leftWords,
  movedWords,
  type HeadingChoice,
} from "../shared/imports";
import { encodings, type Encoding } from "../shared/encodings";
import { itemsText } from "../shared/mediaItems";
import type { Project } from "../shared/model";
import { lossText } from "../shared/newer";
import { actName, chapterName } from "../shared/scenes";
import { desktopFile } from "./desktopMenu";
import {
  openFile,
  storePictures,
  type Choices,
  type Opened,
} from "./importing";
import { saveAndLeave } from "./leaving";
import { Compare } from "./Planning";
import { count, replaceNote } from "./ProjectPreview";
import { projectAddress } from "./route";
import { api, type Snapshot, type Studio } from "./store";
import { ask, FilePicker, inOneLine, notify } from "./ui";
import { useTask } from "./useTask";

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
      <h3>Import project</h3>
      <small>
        Word (.docx), rich text (.rtf), Markdown, plain text, Final Draft
        (.fdx), Fountain, or a project saved by Script Orchard. A .zip can hold
        a Scrivener project, a NovelCrafter export or one text file for each
        chapter. You see what a file holds before anything changes.
      </small>
      {error && <p role="alert">{error}</p>}
      {window.orchard ? (
        <button
          className="secondary self-start"
          disabled={busy}
          onClick={() => choose(() => desktopFile())}
        >
          Choose file…
        </button>
      ) : (
        <FilePicker
          label="Choose file…"
          accept={policy.extensions.map((x) => "." + x).join(",")}
          disabled={busy}
          onFile={(file) => choose(async () => file)}
        />
      )}
      {busy && <p role="status">Reading the file…</p>}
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
        Backup passphrase
        <input
          autoFocus
          type="password"
          value={phrase}
          onChange={(e) => secret(e.target.value)}
        />
      </label>
      <button className="primary" disabled={busy}>
        Unlock backup
      </button>
      <button type="button" onClick={cancel}>
        Cancel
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
      title = "“" + project.title + "”";
    s.go(mine.scene);
    s.show("");
    await s.save("Import").catch(() => {});
    // The notice stays under Recent messages, so this can come much later.
    async function undo() {
      s.flushEdits();
      const { changed, stay } = changedParts(s.latest.current, mine);
      const some = inOneLine([...changed.values()]);
      if (
        changed.size &&
        !(await ask({
          title: "Move what you added to the trash?",
          body:
            `${title} is not as you added it: ${some} changed since. All of it goes to the trash, where you can recover it. What was not in the file stays in the project.` +
            (stay.length
              ? ` The trash can’t hold ${inOneLine(stay)}, so that stays too.`
              : ""),
          confirm: "Move to trash",
        }))
      )
        return notify(title + " stays in the project", { undo });
      const out = (copy: Project) => takeOut(copy, mine);
      if (changed.size) s.undoable("Moved " + title + " to the trash", out);
      else s.update(out);
      void s.save("Restore").catch(() => {});
    }
    notify("Added " + title, { seconds: 30, undo });
  }
  async function replace() {
    const before = await s.save();
    const project = await storePictures(file),
      title = "“" + project.title + "”";
    s.replace(project, "Import");
    const imported = s.save().catch(() => 0);
    async function undo() {
      try {
        if (
          (await s.save()) !== (await imported) &&
          !(await ask({
            title: "Go back to the project before the import?",
            body: `The project changed since you imported ${title}. Those changes stay in Revision history.`,
            confirm: "Go back",
          }))
        )
          return notify(title + " stays", { undo });
        const old = await api<Snapshot>("history/" + before);
        s.replace(old.project, "Restore");
      } catch (e) {
        notify((e as Error).message, { tone: "error", undo });
      }
    }
    notify("Replaced the project with " + title, { seconds: 30, undo });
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
  const open = s.p.title.trim() || "Untitled project",
    empty = isEmpty(project),
    // A project saved here may hold settings that are worth keeping.
    nothing = empty && file.kind !== "json" && !archive;
  return (
    <div className="stack import-found">
      {(error || reading.error) && <p role="alert">{error || reading.error}</p>}
      <div>
        <h3 ref={heading} tabIndex={-1}>
          {project.title.trim() || "Untitled project"}
        </h3>
        <small>
          {[kinds[file.kind], file.name, project.author.trim()]
            .filter(Boolean)
            .join(" · ")}
        </small>
      </div>
      {!!lost.length && (
        <p role="alert" className="import-loss">
          {lossText(lost)}
        </p>
      )}
      {!!missing?.length && (
        <p role="alert" className="import-loss">
          {`This file names pictures or recordings that are not in it, and the open project doesn’t have them: ${itemsText(missing)}. You can import it and add them again afterwards.`}
        </p>
      )}
      {nothing ? (
        <p role="alert">
          There is no text in this file, so there is nothing to import.
        </p>
      ) : empty ? (
        <p>There is no text in this project yet.</p>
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
            Includes {archive.media.length} media{" "}
            {archive.media.length === 1 ? "file" : "files"}. Opens as an
            independent project. The current project stays intact.
          </p>
          <button
            className="primary"
            disabled={busy || !owner}
            onClick={() => run(() => create(archive))}
          >
            Import as new project
          </button>
          {token && owner && (
            <>
              <button
                disabled={busy}
                onClick={() => run(() => create(archive, token))}
              >
                Open linked file
              </button>
              <small>
                Work in a new local project. Use File → Save to linked project
                file to update the original during this session.
              </small>
            </>
          )}
          {!owner && (
            <small>Only the workspace owner can create projects.</small>
          )}
        </>
      ) : (
        !nothing && (
          <>
            <fieldset className="import-places" disabled={busy}>
              <legend>Where should it go?</legend>
              {owner &&
                option(
                  "new",
                  "Into a new project",
                  "The open project stays as it is.",
                )}
              {option(
                "add",
                "Into “" + open + "”, at the end",
                "Everything that is there stays, with its title page, goals and settings. The title page of the file is not used.",
              )}
              {option("replace", "In place of “" + open + "”", replaceNote)}
            </fieldset>
            {place === "add" && gamesClash(s.p, project) && (
              <p className="import-loss">
                The dialogue and quests of this file are not added, because the
                open project has its own.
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
              Import project
            </button>
          </>
        )
      )}
      <button disabled={busy} onClick={back}>
        Back
      </button>
      {busy && <p role="status">Importing…</p>}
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
          {kind === "scrivener" ? "Largest folders" : "Largest headings"}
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
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      {encoding && (
        <label>
          Letters
          <select
            value={encoding}
            aria-disabled={busy}
            onChange={(e) =>
              !busy && choose({ encoding: e.target.value as Encoding })
            }
          >
            {Object.entries(encodings).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
          <small>
            This file does not say which letters it uses. Choose others if the
            text looks wrong.
          </small>
        </label>
      )}
    </div>
  );
}

/** Counts, chapters, and what became of everything else in the file. */
function Holds({ file }: { file: Opened }) {
  const { project, contents, left, moved } = file;
  const { acts, scenes, words, pictures, footnotes, start } = contents;
  const chapters = acts.reduce((n, act) => n + act.chapters.length, 0);
  const named = ({ names }: { names?: string[] }) =>
    names ? ": " + names.join(", ") : "";
  let n = 0;
  return (
    <>
      <p className="import-counts">
        {[
          acts.length > 1 && count(acts.length, "act", "acts"),
          count(chapters, "chapter", "chapters"),
          count(scenes, "scene", "scenes"),
          count(words, "word", "words"),
          count(pictures, "picture", "pictures"),
          count(footnotes, "footnote", "footnotes"),
          count(project.entries.length, "Codex entry", "Codex entries"),
          count(project.snippets.length, "snippet", "snippets"),
          count(project.chats.length, "chat", "chats"),
        ]
          .filter((part) => part && !part.startsWith("0 "))
          .join(" · ")}
      </p>
      {start && (
        <p className="import-start">
          <small>Begins with</small> {start}
          {start.length > 159 && "…"}
        </p>
      )}
      {!!left.length && (
        <section className="import-loss" aria-labelledby="import-left">
          <h4 id="import-left">Not imported</h4>
          <ul>
            {left.map((x) => (
              <li key={x.key}>
                {inWords(leftWords[x.key], x.n)}
                {named(x)}
              </li>
            ))}
          </ul>
        </section>
      )}
      {!!moved.length && (
        <section aria-labelledby="import-moved">
          <h4 id="import-moved">Also imported</h4>
          <ul>
            {moved.map((x) => (
              <li key={x.key}>
                {inWords(movedWords[x.key], x.n)}
                {named(x)}
              </li>
            ))}
          </ul>
        </section>
      )}
      <details className="import-chapters">
        <summary>Show the chapters</summary>
        {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the arrow keys scroll it */}
        <div tabIndex={0} role="region" aria-label="Chapters in this file">
          {acts.map((act, i) => (
            <Fragment key={i}>
              {(acts.length > 1 || act.title) && <h4>{actName(act, i)}</h4>}
              <ol>
                {act.chapters.map((chapter) => (
                  <li key={++n}>
                    <span>{chapterName(chapter, n)}</span>
                    <small>
                      {count(chapter.scenes, "scene", "scenes")} ·{" "}
                      {count(chapter.words, "word", "words")}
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

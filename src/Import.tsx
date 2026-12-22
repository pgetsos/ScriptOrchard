import { useState } from "react";
import { lossText } from "../shared/newer";
import { desktopFile } from "./Desktop";
import { openFile, type Opened } from "./importing";
import { saveAndLeave } from "./leaving";
import { ProjectPreview, replaceNote } from "./ProjectPreview";
import { projectAddress } from "./route";
import { api, type Studio } from "./store";
import { FilePicker } from "./ui";
import { useTask } from "./useTask";

/** Chooses a file. The dialogue shows what it holds before anything changes. */
export function ImportFile({
  busy,
  choose,
}: {
  busy: boolean;
  choose: (pick: () => Promise<File | undefined>) => void;
}) {
  return (
    <section className="stack">
      <h3>Import project</h3>
      <small>
        Portable project, Word DOCX, Script Orchard JSON, NovelCrafter Markdown
        ZIP or Fountain. You see what it holds before anything changes.
      </small>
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
          accept=".scriptorchard,.zip,.json,.docx,.fountain"
          disabled={busy}
          onFile={(file) => choose(async () => file)}
        />
      )}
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

/** What the chosen file holds, and the buttons that import it. */
export function ImportPreview({
  s,
  file: { project, lost, archive, token },
  back,
}: {
  s: Studio;
  file: Opened;
  back: () => void;
}) {
  const { busy, error, run } = useTask();
  const { role } = s.user;
  async function importPortable(link: boolean) {
    await saveAndLeave(s);
    const { id } = await api("projects/portable", "POST", archive);
    if (link && token) await window.orchard!.bind(id, token);
    location.assign(projectAddress(id));
  }
  return (
    <div className="stack">
      {error && <p role="alert">{error}</p>}
      <ProjectPreview
        s={s}
        project={project}
        back={back}
        before={
          !!lost.length && (
            <p role="alert" className="import-loss">
              {lossText(lost)}
            </p>
          )
        }
      >
        {archive ? (
          <>
            <p>
              Includes {archive.media.length} media{" "}
              {archive.media.length === 1 ? "file" : "files"}. Opens as an
              independent project. The current project stays intact.
            </p>
            <button
              className="primary"
              disabled={busy || role !== "owner"}
              onClick={() => run(() => importPortable(false))}
            >
              Import as new project
            </button>
            {token && role === "owner" && (
              <>
                <button
                  disabled={busy}
                  onClick={() => run(() => importPortable(true))}
                >
                  Open linked file
                </button>
                <small>
                  Work in a new local project. Use File → Save to linked project
                  file to update the original during this session.
                </small>
              </>
            )}
            {role !== "owner" && (
              <small>Only the workspace owner can create projects.</small>
            )}
          </>
        ) : (
          <>
            <p>{replaceNote}</p>
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await s.save();
                  s.replace(project, "Import");
                })
              }
            >
              Import project
            </button>
          </>
        )}
      </ProjectPreview>
    </div>
  );
}

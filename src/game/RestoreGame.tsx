import { useMemo, useState } from "react";
import { gameChanges, looseEnds, type Part } from "../../shared/gameChanges";
import {
  gameFiles,
  largestGame,
  readGame,
  type GameFile,
} from "../../shared/gameFile";
import type { Game } from "../../shared/model";
import { lostText } from "../fileNotices";
import { saveAndLeave } from "../leaving";
import { projectAddress } from "../route";
import type { Studio } from "../store";
import { FilePicker, notify } from "../ui";
import { useTask } from "../useTask";
import { restoreAsProject, withUploads } from "./restoring";
import { useLanding } from "./useLanding";
import { number, plural, T, t } from "../i18n";

const shown = 100;

function Names({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <>
      <h4>
        {title} ({number(items.length)})
      </h4>
      <ul>
        {items.slice(0, shown).map((item, i) => (
          <li key={i}>{item}</li>
        ))}
        {items.length > shown && (
          <li>
            {plural(items.length - shown, {
              one: "{n} more not shown",
              other: "{n} more not shown",
            })}
          </li>
        )}
      </ul>
    </>
  );
}
const total = ({ added, changed, removed }: Part) =>
  [
    added.length && t("{n} added", { n: added.length }),
    changed.length && t("{n} changed", { n: changed.length }),
    removed.length && t("{n} removed", { n: removed.length }),
  ]
    .filter(Boolean)
    .join(" · ");

/** Brings a game back from the file that Game JSON saved. */
export function RestoreGame({ s, g }: { s: Studio; g: Game }) {
  const [chosen, choose] = useState<{ name: string; file: GameFile }>();
  const { busy, error, run } = useTask();
  const viewer = s.user.role === "viewer";
  const place = useLanding<HTMLElement>(`${busy} ${!!chosen}`);
  return (
    <section ref={place} tabIndex={-1} aria-label={t("Restore a game")}>
      <h2>{t("Restore a game")}</h2>
      <p>
        <T
          text="Open a <1>game.json</1> or <2>game-export.zip</2> from here or from your game. You see what changes before anything does."
          parts={{ 1: <code />, 2: <code /> }}
        />
      </p>
      {!chosen && (
        <FilePicker
          label={t("Choose game file")}
          accept={gameFiles}
          disabled={busy || viewer}
          onFile={(file) =>
            run(async () => {
              if (file.size > largestGame)
                throw Error("Choose a file under 512 MiB.");
              const bytes = new Uint8Array(await file.arrayBuffer());
              choose({ name: file.name, file: readGame(bytes, t) });
            })
          }
        />
      )}
      {error && <p role="alert">{t(error)}</p>}
      {chosen && (
        <Preview
          key={chosen.name}
          s={s}
          g={g}
          {...chosen}
          close={() => choose(undefined)}
        />
      )}
    </section>
  );
}
function Preview({
  s,
  g,
  name,
  file,
  close,
}: {
  s: Studio;
  g: Game;
  name: string;
  file: GameFile;
  close: () => void;
}) {
  const { busy, error, run } = useTask();
  const [step, report] = useState("");
  const { game } = file;
  const changes = useMemo(() => gameChanges(g, game, t), [g, game]);
  const loose = useMemo(() => looseEnds(s.p, game, t), [s.p, game]);
  const { before, after } = changes.recordings;
  const same = !changes.parts.length && !changes.moved && !before && !after;
  const leftOut = (unread: string[]) => {
    if (unread.length)
      notify(
        t("Left out because the recording could not be read: {names}.", {
          names:
            unread.length > 5
              ? t("{names} and {n} more", {
                  names: unread.slice(0, 5).join(", "),
                  n: unread.length - 5,
                })
              : unread.join(", "),
        }),
        { tone: "error", seconds: 20 },
      );
  };
  const uploads = file.recordings.size;
  async function here() {
    report(t("Saving a snapshot…"));
    await s.save("Snapshot");
    const { game, unread } = await withUploads(file, (done) =>
      report(t("Storing recordings, {done} of {n}…", { done, n: uploads })),
    );
    s.undoable(t("Restored the game from {name}", { name }), (p) => {
      p.game = game;
    });
    leftOut(unread);
    close();
    await s.save("Restore");
  }
  async function apart() {
    report(t("Creating the project…"));
    await saveAndLeave(s);
    const { id } = await restoreAsProject(file);
    location.assign(projectAddress(id, "game"));
  }
  return (
    <div className="restore-game">
      <h3>{file.title.trim() || name}</h3>
      <p role="status">
        {[
          plural(game.lines.length, {
            one: "{n} dialogue line",
            other: "{n} dialogue lines",
          }),
          plural(game.variables.length, {
            one: "{n} variable",
            other: "{n} variables",
          }),
          plural(game.quests.length, { one: "{n} quest", other: "{n} quests" }),
          plural(after, { one: "{n} recording", other: "{n} recordings" }),
        ].join(" · ")}
      </p>
      {file.lost.length > 0 && (
        <p role="alert" className="import-loss">
          {lostText(file.lost)}
        </p>
      )}
      <details open>
        <summary>{t("What changes in this project")}</summary>
        {same && <p>{t("Nothing. This project already has the same game.")}</p>}
        {changes.moved && (
          <p>
            {t("The same content in another order. The file’s order is used.")}
          </p>
        )}
        {changes.parts.map((part) => (
          <details key={part.name}>
            <summary>
              {part.name} · {total(part)}
            </summary>
            <Names title={t("Added", {}, "list")} items={part.added} />
            <Names title={t("Changed", {}, "list")} items={part.changed} />
            <Names title={t("Removed", {}, "list")} items={part.removed} />
          </details>
        ))}
        {(before > 0 || after > 0) && (
          <p>
            {t("Recordings: {before} here now, {after} from the file.", {
              before,
              after,
            })}
          </p>
        )}
      </details>
      {(file.silent.length > 0 ||
        loose.scenes.length > 0 ||
        loose.characters.length > 0 ||
        loose.renamed.length > 0) && (
        <details open className="restore-notes">
          <summary>{t("Check these")}</summary>
          <Names
            title={t(
              "Recordings that are not in the file. If you have the ZIP, choose that",
            )}
            items={file.silent}
          />
          <Names
            title={t("Lines from scenes that this project doesn’t have")}
            items={loose.scenes}
          />
          <Names
            title={t(
              "Lines of characters that this project’s Codex doesn’t have",
            )}
            items={loose.characters}
          />
          <Names
            title={t("Speakers that take the name in your Codex")}
            items={loose.renamed}
          />
        </details>
      )}
      {error && <p role="alert">{t(error)}</p>}
      {busy && <p role="status">{step}</p>}
      <div className="flow">
        <button
          className="primary"
          disabled={busy || same}
          onClick={() => run(here)}
        >
          {t("Replace the game in this project")}
        </button>
        {s.user.role === "owner" && (
          <button disabled={busy} onClick={() => run(apart)}>
            {t("Open as a new project")}
          </button>
        )}
        <button disabled={busy} onClick={close}>
          {t("Cancel")}
        </button>
      </div>
      <small>
        {t(
          "A snapshot of this project is saved first. A new project gets an empty scene and Codex entry for each one that the lines name.",
        )}
      </small>
    </div>
  );
}

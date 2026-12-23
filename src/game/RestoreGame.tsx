import { useMemo, useState } from "react";
import { gameChanges, looseEnds, type Part } from "../../shared/gameChanges";
import {
  gameFiles,
  largestGame,
  readGame,
  type GameFile,
} from "../../shared/gameFile";
import type { Game } from "../../shared/model";
import { lossText } from "../../shared/newer";
import { saveAndLeave } from "../leaving";
import { projectAddress } from "../route";
import type { Studio } from "../store";
import { FilePicker, notify } from "../ui";
import { useTask } from "../useTask";
import { restoreAsProject, withUploads } from "./restoring";
import { useLanding } from "./useLanding";

const shown = 100;
const count = (n: number, one: string, many: string) =>
  n + " " + (n === 1 ? one : many);
function Names({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <>
      <h4>
        {title} ({items.length})
      </h4>
      <ul>
        {items.slice(0, shown).map((item, i) => (
          <li key={i}>{item}</li>
        ))}
        {items.length > shown && <li>{items.length - shown} more not shown</li>}
      </ul>
    </>
  );
}
const total = ({ added, changed, removed }: Part) =>
  [
    added.length && added.length + " added",
    changed.length && changed.length + " changed",
    removed.length && removed.length + " removed",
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
    <section ref={place} tabIndex={-1} aria-label="Restore a game">
      <h2>Restore a game</h2>
      <p>
        Open a <code>game.json</code> or <code>game-export.zip</code> from here
        or from your game. You see what changes before anything does.
      </p>
      {!chosen && (
        <FilePicker
          label="Choose game file"
          accept={gameFiles}
          disabled={busy || viewer}
          onFile={(file) =>
            run(async () => {
              if (file.size > largestGame)
                throw Error("Choose a file under 512 MiB.");
              const bytes = new Uint8Array(await file.arrayBuffer());
              choose({ name: file.name, file: readGame(bytes) });
            })
          }
        />
      )}
      {error && <p role="alert">{error}</p>}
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
  const [step, say] = useState("");
  const { game } = file;
  const changes = useMemo(() => gameChanges(g, game), [g, game]);
  const loose = useMemo(() => looseEnds(s.p, game), [s.p, game]);
  const { before, after } = changes.recordings;
  const same = !changes.parts.length && !changes.moved && !before && !after;
  const leftOut = (unread: string[]) => {
    if (unread.length)
      notify(
        "Left out because the recording could not be read: " +
          unread.slice(0, 5).join(", ") +
          (unread.length > 5 ? " and " + (unread.length - 5) + " more" : "") +
          ".",
        { tone: "error", seconds: 20 },
      );
  };
  const uploads = file.recordings.size;
  async function here() {
    say("Saving a snapshot…");
    await s.save("Snapshot");
    const { game, unread } = await withUploads(file, (done) =>
      say(`Storing recordings, ${done} of ${uploads}…`),
    );
    s.undoable("Restored the game from " + name, (p) => {
      p.game = game;
    });
    leftOut(unread);
    close();
    await s.save("Restore");
  }
  async function apart() {
    say("Creating the project…");
    await saveAndLeave(s);
    const { id } = await restoreAsProject(file);
    location.assign(projectAddress(id, "game"));
  }
  return (
    <div className="restore-game">
      <h3>{file.title.trim() || name}</h3>
      <p role="status">
        {[
          count(game.lines.length, "dialogue line", "dialogue lines"),
          count(game.variables.length, "variable", "variables"),
          count(game.quests.length, "quest", "quests"),
          count(after, "recording", "recordings"),
        ].join(" · ")}
      </p>
      {file.lost.length > 0 && (
        <p role="alert" className="import-loss">
          {lossText(file.lost)}
        </p>
      )}
      <details open>
        <summary>What changes in this project</summary>
        {same && <p>Nothing. This project already has the same game.</p>}
        {changes.moved && (
          <p>The same content in another order. The file’s order is used.</p>
        )}
        {changes.parts.map((part) => (
          <details key={part.name}>
            <summary>
              {part.name} · {total(part)}
            </summary>
            <Names title="Added" items={part.added} />
            <Names title="Changed" items={part.changed} />
            <Names title="Removed" items={part.removed} />
          </details>
        ))}
        {(before > 0 || after > 0) && (
          <p>
            Recordings: {before} here now, {after} from the file.
          </p>
        )}
      </details>
      {(file.silent.length > 0 ||
        loose.scenes.length > 0 ||
        loose.characters.length > 0 ||
        loose.renamed.length > 0) && (
        <details open className="restore-notes">
          <summary>Check these</summary>
          <Names
            title="Recordings that are not in the file. If you have the ZIP, choose that"
            items={file.silent}
          />
          <Names
            title="Lines from scenes that this project doesn’t have"
            items={loose.scenes}
          />
          <Names
            title="Lines of characters that this project’s Codex doesn’t have"
            items={loose.characters}
          />
          <Names
            title="Speakers that take the name in your Codex"
            items={loose.renamed}
          />
        </details>
      )}
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">{step}</p>}
      <div className="flow">
        <button
          className="primary"
          disabled={busy || same}
          onClick={() => run(here)}
        >
          Replace the game in this project
        </button>
        {s.user.role === "owner" && (
          <button disabled={busy} onClick={() => run(apart)}>
            Open as a new project
          </button>
        )}
        <button disabled={busy} onClick={close}>
          Cancel
        </button>
      </div>
      <small>
        A snapshot of this project is saved first. A new project gets an empty
        scene and Codex entry for each one that the lines name.
      </small>
    </div>
  );
}

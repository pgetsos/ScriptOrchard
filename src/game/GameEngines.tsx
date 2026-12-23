import { zipSync, strToU8 } from "fflate";
import { useDeferredValue, useMemo, useState } from "react";
import license from "../../LICENSE?raw";
import {
  engineLosses,
  gameEngines,
  packEngine,
  type GameEngine,
} from "../../shared/engines/packs";
import type { Loss } from "../../shared/engines/plan";
import type { Game } from "../../shared/model";
import { exportAudio } from "../media";
import { saveFile } from "../portable";
import type { Studio } from "../store";
import { notify } from "../ui";
import importer from "../unity/Editor/StoryImporter.cs?raw";
import unityHelp from "../unity/README.txt?raw";
import example from "../unity/StoryExample.cs?raw";
import runner from "../unity/StoryRunner.cs?raw";
import story from "../unity/Story.cs?raw";
import unrealHelp from "../unreal/README.txt?raw";
import tables from "../unreal/ScriptOrchardTables.h?raw";
import { useTask } from "../useTask";
import { Losses } from "./Losses";

const code: Record<GameEngine, Record<string, string>> = {
  unity: {
    "README.txt": unityHelp,
    "Story.cs": story,
    "StoryRunner.cs": runner,
    "StoryExample.cs": example,
    "Editor/StoryImporter.cs": importer,
  },
  unreal: {
    "README.txt": unrealHelp,
    "Source/ScriptOrchardTables.h": tables,
  },
};
const about: Record<GameEngine, string> = {
  unity:
    "For Unity 2021 or newer. The story becomes an asset, and a script plays it with its conditions, effects and quests.",
  unreal:
    "For Unreal Engine 5. The story becomes data tables with a matching C++ struct for each. Your game applies the rules, which the README explains.",
};
/** The story for Unity or Unreal, with scripts and recordings. */
export function GameEngines({
  s,
  g,
  blocked,
}: {
  s: Studio;
  g: Game;
  blocked: boolean;
}) {
  const [engine, setEngine] = useState<GameEngine>("unity");
  // A download that waits because some recordings need a look.
  const [ready, wait] = useState<{
    game: Game;
    engine: GameEngine;
    zip: Blob;
    trouble: Loss[];
  }>();
  const { busy, error, run } = useTask();
  const game = useDeferredValue(g),
    { title } = s.p;
  const losses = useMemo(
    () => engineLosses(title, game, engine),
    [title, game, engine],
  );
  const { name, file } = gameEngines[engine];
  const waiting = ready?.game === g && ready.engine === engine && ready;
  function save(zip: Blob) {
    saveFile(zip, file);
    wait(undefined);
    notify(name + " files downloaded.");
  }
  async function pack() {
    const { files, trouble } = await packEngine(title, g, engine, exportAudio);
    for (const [path, text] of Object.entries(code[engine]))
      files[path] = strToU8(text);
    files["LICENSE.txt"] = strToU8(license);
    const zip = new Blob([
      new Uint8Array(
        // The same game gives the same file, whatever the time.
        zipSync({ ScriptOrchard: files }, { mtime: new Date(1980, 0, 1) }),
      ),
    ]);
    if (trouble.length) wait({ game: g, engine, zip, trouble });
    else save(zip);
  }
  return (
    <section aria-label="Unity and Unreal">
      <h2>Unity and Unreal</h2>
      <p>
        <strong>Preview.</strong> These files are new and have not been tried
        inside Unity or Unreal yet. Use a copy of your game project first.
      </p>
      <div className="format-options">
        <label>
          Game engine
          <select
            value={engine}
            disabled={busy}
            onChange={(e) => setEngine(e.target.value as GameEngine)}
          >
            {Object.entries(gameEngines).map(([key, { name }]) => (
              <option key={key} value={key}>
                {name} (preview)
              </option>
            ))}
          </select>
        </label>
      </div>
      <p>{about[engine]}</p>
      <p>
        The code in the download uses the{" "}
        <a href="/godot-license.txt" target="_blank" rel="noopener">
          AGPLv3 license
        </a>
        . Your story data is separate.
      </p>
      <Losses losses={losses} />
      {waiting && (
        <div role="status">
          <Losses losses={waiting.trouble} title="Recordings to check" />
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {blocked && <p>Fix the start names listed above first.</p>}
      <button
        disabled={!g.lines.length || blocked || busy}
        onClick={() => (waiting ? save(waiting.zip) : run(pack))}
      >
        {waiting ? "Download anyway" : "Download " + name + " files"}
      </button>
    </section>
  );
}

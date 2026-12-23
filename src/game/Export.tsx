import { ArrowRight, Clapperboard, Plus } from "lucide-react";
import { lazy, Suspense, useMemo } from "react";
import { zipSync, strToU8 } from "fflate";
import godotLicense from "../../LICENSE?raw";
import adapter from "../adapter.gd?raw";
import player from "../player.gd?raw";
import config from "../plugin.cfg?raw";
import plugin from "../plugin.gd?raw";
import runtime from "../script_orchard.gd?raw";
import storyboard from "../storyboard.gd?raw";
import type { Game, Line } from "../../shared/model";
import { continuity, dialogueCsv, entryIssues } from "../../shared/game";
import { analyze } from "../../shared/graph";
import { startLines } from "../../shared/story";
import { listProblems } from "../../shared/voice";
import { SyncGame } from "../Director";
import { exportAudio } from "../media";
import type { Studio } from "../store";
import { notify } from "../ui";
import "./formats.css";

const TranslatorFiles = lazy(() =>
  import("./TranslatorFiles").then((m) => ({ default: m.TranslatorFiles })),
);
const Engines = lazy(() =>
  import("./Engines").then((m) => ({ default: m.Engines })),
);
const GameEngines = lazy(() =>
  import("./GameEngines").then((m) => ({ default: m.GameEngines })),
);
const TwineImport = lazy(() =>
  import("./TwineImport").then((m) => ({ default: m.TwineImport })),
);
const RestoreGame = lazy(() =>
  import("./RestoreGame").then((m) => ({ default: m.RestoreGame })),
);
export function Export({
  s,
  g,
  open,
  add,
  navigate,
}: {
  s: Studio;
  g: Game;
  open: (l: Line) => void;
  add: () => void;
  navigate: (tab: string) => void;
}) {
  const issue = useMemo(
    () => [
      ...continuity(s.p),
      ...analyze(
        g,
        startLines(g).map((l) => l.id),
      ).issues,
    ],
    [s.p, g],
  );
  // Godot rejects the whole file when start names repeat.
  const blocking = entryIssues(g);
  async function save(csv = false) {
    // Recordings travel as files in vo/ beside game.json, so a game with
    // recordings downloads as a ZIP.
    const voice = csv
      ? null
      : await (
          await import("../../shared/gameFile")
        ).packGame(s.p.title, g, exportAudio);
    const zip = voice && Object.keys(voice.files).length > 0;
    if (voice?.unread.length)
      notify(
        "Left out of the export because the recording could not be read: " +
          listProblems(voice.unread, 3) +
          ". Try again before replacing files in your game.",
        { tone: "error", seconds: 20 },
      );
    if (voice?.unplayable.length)
      notify(
        "Convert these recordings to WAV. Godot cannot play them: " +
          listProblems(voice.unplayable, 3) +
          ".",
        { tone: "error", seconds: 20 },
      );
    const url = URL.createObjectURL(
      new Blob(
        [
          csv
            ? dialogueCsv(g)
            : zip
              ? new Uint8Array(
                  // The same game gives the same file, whatever the time.
                  zipSync(
                    { "game.json": strToU8(voice.json), ...voice.files },
                    { mtime: new Date(1980, 0, 1) },
                  ),
                )
              : voice!.json,
        ],
        {
          type: csv
            ? "text/csv;charset=utf-8"
            : zip
              ? "application/zip"
              : "application/json",
        },
      ),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = csv ? "dialogue.csv" : zip ? "game-export.zip" : "game.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  return (
    <div className="game-export">
      <section>
        <h2>Game files</h2>
        <p>
          {g.lines.length} dialogue {g.lines.length === 1 ? "line" : "lines"} ·{" "}
          {g.variables.length}{" "}
          {g.variables.length === 1 ? "variable" : "variables"} ·{" "}
          {g.quests.length} {g.quests.length === 1 ? "quest" : "quests"}
        </p>
        {!g.lines.length && (
          <div className="export-empty">
            <p>Write your first line to start a playable conversation.</p>
            <button
              className="primary"
              onClick={add}
              disabled={s.user.role === "viewer"}
            >
              <Plus />
              New dialogue
            </button>
          </div>
        )}
        {blocking.length > 0 && (
          <div className="export-blocked" role="alert">
            <h3>Fix before exporting to Godot</h3>
            {blocking.map((x) => {
              const target = g.lines.find((l) => l.id === x.line);
              return (
                <div className="flow" key={x.line}>
                  <p className="grow">{x.message}</p>
                  {target && (
                    <button onClick={() => open(target)}>
                      Open line
                      <ArrowRight />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {issue.length > 0 && (
          <details open>
            <summary>Review before exporting · {issue.length}</summary>
            {issue.map((x) => (
              <p key={x}>{x}</p>
            ))}
          </details>
        )}
        <div className="file-grid">
          <div>
            <h3>Story data</h3>
            <p>
              All dialogue, choices, quests, state and translations for your
              game.
            </p>
            <button
              className="primary"
              disabled={!g.lines.length || blocking.length > 0}
              title={
                blocking.length
                  ? "Fix the start names listed above first."
                  : undefined
              }
              onClick={() => save()}
            >
              Game JSON
            </button>
          </div>
          <div>
            <h3>Localization</h3>
            <p>
              Source lines and translations in a spreadsheet for your team.
              Import the translated file under Localization.
            </p>
            <button disabled={!g.lines.length} onClick={() => save(true)}>
              Dialogue CSV
            </button>
          </div>
        </div>
      </section>
      <Suspense>
        <Engines s={s} g={g} />
        <GameEngines s={s} g={g} blocked={blocking.length > 0} />
        <TranslatorFiles s={s} g={g} />
        <RestoreGame s={s} g={g} />
        <TwineImport s={s} />
      </Suspense>
      <section>
        <h2>Cutscenes</h2>
        <p>
          Turn a scene or conversation into a storyboard, or update dialogue in
          an existing storyboard. Download JSON for a compatible editor or copy
          a linear script.
        </p>
        <button onClick={() => navigate("Cutscenes")}>
          <Clapperboard />
          Open Cutscenes
        </button>
      </section>
      <section>
        <h2>Godot 4</h2>
        <p>
          The plugin and runtime use the{" "}
          <a href="/godot-license.txt" target="_blank" rel="noopener">
            AGPLv3 license
          </a>
          . Your story data is separate.
        </p>
        <div className="file-grid">
          <div>
            <h3>Editor plugin</h3>
            <p>
              Extract the add-on at your project root and enable Script Orchard
              in Plugins. In Project → Tools, choose Import Script Orchard story
              and select your JSON.
            </p>
            <button
              onClick={() => {
                const zip = zipSync({
                  "addons/script_orchard/SCRIPT_ORCHARD-LICENSE.txt":
                    strToU8(godotLicense),
                  "addons/script_orchard/storyboard.gd": strToU8(storyboard),
                  "addons/script_orchard/player.gd": strToU8(player),
                  "addons/script_orchard/plugin.gd": strToU8(plugin),
                  "addons/script_orchard/plugin.cfg": strToU8(config),
                  "addons/script_orchard/adapter.gd": strToU8(adapter),
                  "addons/script_orchard/script_orchard.gd": strToU8(runtime),
                });
                const a = document.createElement("a");
                a.href = URL.createObjectURL(
                  new Blob([new Uint8Array(zip)], {
                    type: "application/zip",
                  }),
                );
                a.download = "ScriptOrchard-Godot.zip";
                a.click();
                setTimeout(() => URL.revokeObjectURL(a.href), 2000);
              }}
            >
              Download add-on (.zip)
            </button>
          </div>
          <div>
            <h3>Standalone runtime</h3>
            <p>
              Place the script and <code>game.json</code> at your project root.
              Add the JSON file to your export preset.
            </p>
            <button
              onClick={() => {
                const a = document.createElement("a");
                a.href = URL.createObjectURL(
                  new Blob([runtime], { type: "text/plain" }),
                );
                a.download = "script_orchard.gd";
                a.click();
                setTimeout(() => URL.revokeObjectURL(a.href), 2000);
              }}
            >
              Download runtime (.gd)
            </button>
          </div>
        </div>
        <details>
          <summary>Using the runtime</summary>
          <p>
            Call <code>begin("intro")</code> to start at a named entry. For the
            plugin, load the runtime from{" "}
            <code>res://addons/script_orchard/</code> and the story from{" "}
            <code>res://script_orchard_generated/game.json</code>.
          </p>
          <pre>
            {
              'var story = preload("res://script_orchard.gd").new()\nif story.load_game("res://game.json"):\n    print(story.current())'
            }
          </pre>
        </details>
        <SyncGame s={s} blocked={blocking.length > 0} />
      </section>
    </div>
  );
}

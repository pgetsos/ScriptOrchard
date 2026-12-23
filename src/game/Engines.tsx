import { useDeferredValue, useMemo, useState } from "react";
import {
  storyFormats,
  writeStory,
  type StoryFormat,
} from "../../shared/engines/files";
import type { Game } from "../../shared/model";
import { saveFile } from "../portable";
import type { Studio } from "../store";
import { notify } from "../ui";
import { Losses } from "./Losses";
import { t } from "../i18n";

// i18n
const hints: Record<StoryFormat, string> = {
  ink: "For Ink 1.1 or newer. Your game starts a conversation with ChoosePathString and the name of its start.",
  yarn: "Add the file to a Yarn project. Each start is a node with its name.",
  twee: "For Tweego and other Twee tools. The story uses SugarCube 2.",
  twine:
    "Import the file in Twine 2 under Library. The story uses SugarCube 2, which comes with Twine.",
};
/** Story files for other engines and tools. */
export function Engines({ s, g }: { s: Studio; g: Game }) {
  const [format, setFormat] = useState<StoryFormat>("ink");
  const game = useDeferredValue(g),
    { title } = s.p;
  const story = useMemo(
    () => writeStory(title, game, format, t),
    [title, game, format],
  );
  const { name, file } = storyFormats[format];
  return (
    <section>
      <h2>{t("Ink, Yarn and Twine")}</h2>
      <p>
        {t(
          "Your dialogue with its choices, conditions, effects, quests and named starts, as a file for another tool.",
        )}
      </p>
      <div className="format-options">
        <label>
          {t("Story file")}
          <select
            value={format}
            onChange={(e) => setFormat(e.target.value as StoryFormat)}
          >
            {Object.entries(storyFormats).map(([key, { name }]) => (
              <option key={key} value={key}>
                {t(name)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p>{t(hints[format])}</p>
      <Losses losses={story.losses} />
      <button
        disabled={!g.lines.length}
        onClick={() => {
          saveFile(new Blob([story.text]), file);
          notify(t("{name} file downloaded.", { name: t(name) }));
        }}
      >
        {t("Download story file")}
      </button>
    </section>
  );
}

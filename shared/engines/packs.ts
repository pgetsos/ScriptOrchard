// The download for Unity and Unreal: the story, and its recordings as files
// that keep their names from one export to the next.
import { packGame } from "../gameFile.ts";
import type { Game } from "../model.ts";
import type { Read, VoiceProblem } from "../voice.ts";
import { plainSound } from "./data.ts";
import type { Loss } from "./plan.ts";
import { writeUnity } from "./unity.ts";
import { soundName, writeUnreal } from "./unreal.ts";

export const gameEngines = {
  unity: { name: "Unity", file: "ScriptOrchard-Unity.zip" },
  unreal: { name: "Unreal", file: "ScriptOrchard-Unreal.zip" },
} as const;
export type GameEngine = keyof typeof gameEngines;

/** What the files don't hold, without a look at the recordings. */
export const engineLosses = (title: string, g: Game, engine: GameEngine) =>
  engine === "unity" ? writeUnity(title, g, "").losses : writeUnreal(g).losses;

const utf8 = (text: string) => new TextEncoder().encode(text);
export async function packEngine(
  title: string,
  g: Game,
  engine: GameEngine,
  read: Read,
) {
  const voice = await packGame(title, g, read);
  const files: Record<string, Uint8Array> = {};
  const trouble: Loss[] = [];
  const warn = (reason: string, problems: VoiceProblem[]) => {
    if (problems.length)
      trouble.push({ reason, items: problems.map((p) => p.label) });
  };
  warn("Left out, because these recordings can’t be read", voice.unread);
  if (engine === "unity") {
    warn(
      "Unity can’t play these recordings. Convert them to WAV",
      voice.unplayable,
    );
    const { text } = writeUnity(title, voice.game, voice.revision);
    files["Story/story.json"] = utf8(text);
    for (const [path, bytes] of Object.entries(voice.files))
      files["Story/" + path] = bytes;
  } else {
    const odd = new Set(
      Object.entries(voice.files).flatMap(([path, bytes]) =>
        plainSound(bytes) ? [] : [path],
      ),
    );
    warn(
      "Unreal may refuse these recordings. If it does, convert them to WAV with 16 bits",
      voice.places.filter((p) => odd.has(p.path)),
    );
    for (const [name, text] of Object.entries(writeUnreal(voice.game).files))
      files["Tables/" + name] = utf8(text);
    for (const [path, bytes] of Object.entries(voice.files))
      files["Voice/" + soundName(path) + path.slice(path.lastIndexOf("."))] =
        bytes;
  }
  return { files, trouble, revision: voice.revision };
}

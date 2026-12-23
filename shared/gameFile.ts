// game.json, the file a game reads, and the way back into a project.
import { isZip, unzip } from "./archive.ts";
import { revisionOf } from "./game.ts";
import { english, message, problem, type Say } from "./message.ts";
import type { Game } from "./model.ts";
import { leftOut, newerFile } from "./newer.ts";
import { gameSchema } from "./schema.ts";
import { sha256 } from "./sha256.ts";
import {
  audioKind,
  recordingPath,
  withVoiceFiles,
  type Read,
} from "./voice.ts";

type Holder = { audio?: unknown };
/** The recordings of a line: its own and those of its languages. */
function* holders(
  line: unknown,
): Generator<{ holder: Holder; code: string }, void> {
  if (!line || typeof line !== "object") return;
  yield { holder: line as Holder, code: "" };
  const { takes } = line as { takes?: unknown };
  if (takes && typeof takes === "object")
    for (const [code, take] of Object.entries(takes))
      if (take && typeof take === "object")
        yield { holder: take as Holder, code };
}
/** Replaces each recording. Without a new value the line loses it. */
function mapAudio(lines: unknown[], change: Change) {
  for (const line of lines)
    for (const { holder, code } of holders(line)) {
      if (typeof holder.audio !== "string") continue;
      const audio = change(holder.audio, line as Named, code);
      if (audio === undefined) delete holder.audio;
      else holder.audio = audio;
    }
}
type Named = { id?: unknown; speaker?: unknown; text?: unknown };
type Change = (audio: string, line: Named, code: string) => string | undefined;
const clip = (text: string, most: number) =>
  text.length > most ? text.slice(0, most).trimEnd() + "…" : text;
const label = (l: Named, say: Say) =>
  clip(String(l.speaker || say(message("Narration"))), 60) +
  " · " +
  (clip(
    String(l.text || "")
      .replace(/\s+/g, " ")
      .trim(),
    60,
  ) || String(l.id || ""));

/** Stands in for a recording while the schema looks at the game. */
const standIn = (n: number) => "media:recording-" + n;

/** The same game in one fixed order, whatever order its parts were made in. */
export function ordered(game: Game): Game {
  const { success, data } = gameSchema.safeParse(structuredClone(game));
  return sortLanguages(success ? data : game) as Game;
}
const byLanguage = new Set([
  "translations",
  "translatedFrom",
  "approvals",
  "takes",
]);
function sortLanguages(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(sortLanguages);
  return Object.fromEntries(
    Object.entries(value).map(([key, part]) => {
      const inner = sortLanguages(part);
      return [
        key,
        byLanguage.has(key) && inner && typeof inner === "object"
          ? Object.fromEntries(
              Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1)),
            )
          : inner,
      ];
    }),
  );
}
/**
 * game.json with its recordings, for a download. A game that was restored from
 * these files gives the same files again.
 */
export async function packGame(title: string, game: Game, read: Read) {
  const voice = await withVoiceFiles(ordered(game), read);
  const names = Object.keys(voice.files).sort();
  // Another recording under the same name is another revision too.
  const sounds = names.map((name) => name + sha256(voice.files[name])).join();
  const revision = revisionOf(voice.game, sounds);
  const json = JSON.stringify(
    { version: 1, project: title, revision, ...voice.game },
    null,
    2,
  );
  return { ...voice, revision, json };
}

export const gameFiles = ".json,.zip";
/** What a file may take. Recordings are most of it. */
export const largestGame = 512 * 1024 * 1024;
const largestJson = 32 * 1024 * 1024;

export type GameFile = {
  title: string;
  /** Recordings are stand-ins, see `recordings` and placeRecordings. */
  game: Game;
  recordings: Map<string, { path: string; title: string; bytes: Uint8Array }>;
  /** Lines whose recording isn't in the file, or is no recording. */
  silent: string[];
  /** Parts that this version does not know. */
  lost: string[];
};
const notGame = () =>
  Error(
    "This is not a game file. Choose the game.json or game-export.zip that Game JSON under Export saved.",
  );
function textOf(bytes: Uint8Array) {
  if (bytes.length > largestJson)
    throw Error("The story in this file is larger than 32 MiB.");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw Error("This file is damaged, so it can’t be read.");
  }
}
/** Finds game.json and its recordings, also inside a folder. */
function open(bytes: Uint8Array) {
  if (!isZip(bytes)) return { json: textOf(bytes), files: new Map() };
  const files = unzip(bytes, {
    wanted: (name) =>
      !name.startsWith("__MACOSX/") &&
      /(^|\/)(game\.json|vo\/[^/]+)$/.test(name),
    maxBytes: largestGame,
    maxFiles: 50_000,
  });
  const [main] = [...files.keys()]
    .filter((name) => name.endsWith("game.json"))
    .sort((a, b) => a.length - b.length);
  if (!main) throw notGame();
  const folder = main.slice(0, -"game.json".length);
  const recordings = new Map<string, Uint8Array>();
  for (const [name, body] of files)
    if (name.startsWith(folder + "vo/"))
      recordings.set(name.slice(folder.length), body);
  return { json: textOf(files.get(main)!), files: recordings };
}
/** Reads a file that somebody chose. It can hold anything. */
export function readGame(bytes: Uint8Array, say: Say = english): GameFile {
  const { json, files } = open(bytes);
  let raw: any;
  try {
    raw = JSON.parse(json);
  } catch {
    throw notGame();
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw notGame();
  if (Array.isArray(raw.acts) || raw.project?.acts)
    throw Error(
      "This file holds a whole project, not only a game. Import it under Project export.",
    );
  if (!Array.isArray(raw.lines) || !Array.isArray(raw.variables))
    throw notGame();
  const { version, project, revision: _, ...story } = raw;
  const newer = typeof version === "number" && version > 1;

  const recordings: GameFile["recordings"] = new Map(),
    known = new Map<string, string>();
  const silent = new Set<string>();
  mapAudio(story.lines, (audio, line, code) => {
    // Older files hold recordings inside the text.
    if (audio.startsWith("data:")) return audio;
    const seen = known.get(audio);
    if (seen) return seen;
    const body = recordingPath.test(audio) ? files.get(audio) : undefined;
    if (!body || !audioKind(body)) {
      silent.add(label(line, say) + (code ? " (" + clip(code, 20) + ")" : ""));
      return undefined;
    }
    const name = standIn(recordings.size);
    known.set(audio, name);
    recordings.set(name, { path: audio, title: audio.slice(3), bytes: body });
    return name;
  });
  const { success, data, error } = gameSchema.safeParse(story);
  if (!success) {
    if (newer) throw Error(newerFile);
    const { path, message: said } = error.issues[0],
      reason = clip(said, 200);
    throw path.length
      ? problem(
          "This game file is damaged or was changed by hand, at {place}: {reason}.",
          { place: clip(path.join(" → "), 120), reason },
        )
      : problem("This game file is damaged or was changed by hand: {reason}.", {
          reason,
        });
  }
  return {
    title: typeof project === "string" ? project : "",
    game: data,
    recordings,
    silent: [...silent],
    lost: leftOut(story, data),
  };
}
/** Puts the stored recordings where their stand-ins are. */
export function placeRecordings(game: Game, stored: Map<string, string>) {
  const copy = structuredClone(game);
  mapAudio(copy.lines, (name) =>
    name.startsWith("media:") ? stored.get(name) : name,
  );
  return copy;
}

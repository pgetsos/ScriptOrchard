import policy from "../../packaging/standalone/policy.json";
import { projectAround } from "../../shared/gameChanges";
import { placeRecordings, type GameFile } from "../../shared/gameFile";
import { sha256 } from "../../shared/sha256";
import { audioKind } from "../../shared/voice";
import { playableAudio, storeAudio } from "../media";
import { api } from "../store";

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** Stores one recording. The server takes only so many files in a minute. */
async function upload(data: Blob, title: string) {
  for (let tries = 0; ; tries++)
    try {
      return await storeAudio(data, title);
    } catch (e: any) {
      if (e.status !== 429 || tries > 9) throw e;
      await wait(1000 * Math.min(60, Math.max(1, e.retryAfter ?? 20)));
    }
}
const blobOf = (bytes: Uint8Array) => new Blob([new Uint8Array(bytes)]);

/**
 * Uploads the recordings of a file to this project. Returns the game that
 * uses them, and the names of recordings that no browser can read.
 */
export async function withUploads(
  file: GameFile,
  progress: (done: number) => void,
) {
  const stored = new Map<string, string>();
  const unread: string[] = [];
  let done = 0;
  for (const [name, { title, bytes }] of file.recordings) {
    const data = blobOf(bytes);
    if (await playableAudio(data).catch(() => undefined))
      stored.set(name, await upload(data, title));
    else unread.push(title);
    progress(++done);
  }
  return { game: placeRecordings(file.game, stored), unread };
}

/** The formats that Godot plays, as the server names them. */
const types: Record<string, string> = {
  wav: "audio/wav",
  ogg: "audio/ogg",
  mp3: "audio/mpeg",
};
const inBase64 = (data: Blob) =>
  new Promise<string>((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => fail(Error("A recording could not be read."));
    reader.readAsDataURL(data);
  });
/** Makes a project around the game, in one request that works or changes nothing. */
export async function restoreAsProject(file: GameFile) {
  const media = [];
  const stored = new Map<string, string>();
  const unread: string[] = [];
  let size = 0;
  for (const [name, { title, bytes }] of file.recordings) {
    const audio = await playableAudio(blobOf(bytes)).catch(() => undefined);
    if (!audio) {
      unread.push(title);
      continue;
    }
    const body = new Uint8Array(await audio.arrayBuffer());
    size += Math.ceil(body.length / 3) * 4;
    if (size > policy.portableLimit * 0.9)
      throw Error(
        "The recordings are too large to open as a new project. Create a project, open it and restore the game there.",
      );
    const id = name.slice("media:".length);
    stored.set(name, name);
    media.push({
      id,
      title,
      mime: types[audioKind(body)],
      data: await inBase64(audio),
      checksum: sha256(body),
    });
  }
  const project = projectAround(file.title, placeRecordings(file.game, stored));
  const { id } = await api<{ id: string }>("projects/portable", "POST", {
    format: "ScriptOrchard/1",
    project,
    media,
  });
  return { id, unread };
}

// Godot exports carry recordings as separate files next to game.json instead
// of base64 inside it. Line and take `audio` fields become relative paths such
// as "vo/<line id>.<locale or default>.wav", which the runtime resolves
// against the folder game.json was loaded from.
import { english, message, type Say } from "./message.ts";
import type { Game, Line } from "./model.ts";

export type Read = (
  value: string,
) => Promise<{ bytes: Uint8Array; mime: string }>;

/** What a recording is, by its first bytes. The stored type can be wrong. */
export function audioKind(bytes: Uint8Array) {
  const text = (at: number, value: string) =>
    bytes.length >= at + value.length &&
    [...value].every((c, i) => bytes[at + i] === c.charCodeAt(0));
  if (text(0, "RIFF") && text(8, "WAVE")) return "wav";
  // Ogg is only a container. Godot plays the Vorbis kind.
  if (text(0, "OggS")) return text(28, "OpusHead") ? "opus" : "ogg";
  if (text(0, "fLaC")) return "flac";
  if (text(4, "ftyp")) return "mp4";
  if (
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  )
    return "webm";
  if (text(0, "ID3") || (bytes[0] === 0xff && (bytes[1] & 0xe6) === 0xe2))
    return "mp3";
  return "";
}
const declared = (mime: string) =>
  /^audio\/(x-|vnd\.)?(wav|wave|ogg|mpeg|mp3|webm|mp4|opus|flac)\b/
    .exec(mime.toLowerCase())?.[2]
    .replace("mpeg", "mp3")
    .replace("wave", "wav") || "";

/** Where a WAV file describes its samples. */
export function wavFormat(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 12, n = 0; at + 24 <= bytes.length && n < 1000; n++) {
    const size = view.getUint32(at + 4, true);
    if (view.getUint32(at) === 0x666d7420)
      return {
        at: at + 8,
        tag: view.getUint16(at + 8, true),
        channels: view.getUint16(at + 10, true),
        bits: view.getUint16(at + 22, true),
        // The real format when the tag says "extensible".
        plain:
          size >= 26 && at + 34 <= bytes.length
            ? view.getUint16(at + 32, true)
            : 0,
      };
    at += 8 + size + (size % 2);
  }
}
const extensible = 0xfffe;
/**
 * Studio software often labels ordinary PCM as "extensible", which Godot
 * refuses. The samples are the same, so a copy with the plain label works.
 */
function plainWav(bytes: Uint8Array) {
  const format = wavFormat(bytes);
  if (format?.tag !== extensible || ![1, 3].includes(format.plain))
    return bytes;
  const copy = bytes.slice();
  copy[format.at] = format.plain;
  copy[format.at + 1] = 0;
  return copy;
}
/** Whether the Godot runtime loads this recording, judged by its start. */
export function godotPlays(bytes: Uint8Array) {
  const kind = audioKind(bytes);
  if (kind !== "wav") return kind === "ogg" || kind === "mp3";
  const format = wavFormat(bytes);
  if (!format) return true;
  return (
    [1, 3].includes(format.tag === extensible ? format.plain : format.tag) &&
    (format.channels === 1 || format.channels === 2) &&
    [8, 16, 24, 32].includes(format.bits)
  );
}

/** Every recording path an export has ever written. */
export const recordingPath =
  /^vo\/[A-Za-z0-9_-]{1,120}\.[A-Za-z0-9_-]{1,120}\.(wav|ogg|mp3|opus|flac|mp4|webm)$/;

export function hash(text: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++)
    h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(36);
}
// "a.b" and "a_b", or "Ab" and "ab" on Windows and macOS, must not share a
// file. A name that cannot be written as it is gets a hash of the original,
// so it never depends on which other lines exist.
const readable = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80);
const reserved = /^(con|prn|aux|nul|com\d|lpt\d)$/;
export const lineName = (id: string) =>
  /^[a-z0-9_-]{1,80}$/.test(id) && !reserved.test(id)
    ? id
    : readable(id) + "-" + hash(id);
export const localeName = (code: string) =>
  !code
    ? "default"
    : /^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|\d{3}))?$/.test(code)
      ? code
      : readable(code) + "-" + hash(code);

export type VoiceProblem = { line: string; locale: string; label: string };
const label = (l: Line, code: string) =>
  (l.speaker || "Narration") +
  " · “" +
  (l.text.trim().slice(0, 40) || l.id) +
  "”" +
  (code ? " (" + code + ")" : "");
/** "Mira · “Hello”; Ivo · “No” and 3 more" */
/** The name of a line as people see it. The server says it in English. */
export const problemLabel = ({ label }: VoiceProblem, say: Say) =>
  label.replace(/^Narration(?= · )/, () => say(message("Narration")));
export function listProblems(
  problems: VoiceProblem[],
  limit = 5,
  say: Say = english,
) {
  const names = problems
    .slice(0, limit)
    .map((p) => problemLabel(p, say))
    .join("; ");
  return problems.length > limit
    ? say(
        message("{names} and {n} more", { names, n: problems.length - limit }),
      )
    : names;
}

/**
 * Replaces every recording in a copy of the game with a file path. Files are
 * returned, or handed to `store` one at a time when there may be many.
 */
export async function withVoiceFiles(
  game: Game,
  read: Read,
  store?: (path: string, bytes: Uint8Array) => Promise<void>,
) {
  const copy = structuredClone(game);
  const files: Record<string, Uint8Array> = {};
  const paths = new Set<string>();
  const done = new Map<string, { path?: string; plays: boolean }>();
  // Recordings that could not be read, and those Godot cannot play.
  const unread: VoiceProblem[] = [],
    unplayable: VoiceProblem[] = [];
  const missing: string[] = [];
  // Every use of a file. Two lines can share one.
  const places: (VoiceProblem & { path: string })[] = [];
  async function convert(value: string, line: Line, locale: string) {
    let known = done.get(value);
    if (!known) {
      known = { plays: true };
      const data = await read(value).catch(() => undefined);
      const found = data && audioKind(data.bytes);
      const kind = found || (data?.bytes.length && declared(data.mime));
      if (data && kind) {
        const name = "vo/" + lineName(line.id) + "." + localeName(locale);
        let path = name + "." + kind;
        for (let n = 2; paths.has(path.toLowerCase()); n++)
          path = name + "-" + n + "." + kind;
        paths.add(path.toLowerCase());
        known.path = path;
        const bytes = kind === "wav" ? plainWav(data.bytes) : data.bytes;
        known.plays = godotPlays(bytes);
        if (store) await store(path, bytes);
        else files[path] = bytes;
      }
      done.set(value, known);
    }
    const problem = { line: line.id, locale, label: label(line, locale) };
    if (!known.path) {
      missing.push(line.id);
      unread.push(problem);
    } else {
      places.push({ ...problem, path: known.path });
      if (!known.plays) unplayable.push(problem);
    }
    return known.path;
  }
  for (const line of copy.lines) {
    const source = line.audio;
    if (source) line.audio = await convert(source, line, "");
    for (const [code, take] of Object.entries(line.takes || {}))
      if (take.audio)
        take.audio =
          !code && take.audio === source
            ? line.audio
            : await convert(take.audio, line, code);
  }
  return {
    game: copy,
    files,
    paths: [...done.values()].flatMap((x) => x.path ?? []),
    places,
    missing,
    unread,
    unplayable,
  };
}

/** Reads inline data URIs; other values go to `fallback`. */
export const readInline =
  (fallback?: Read): Read =>
  async (value) => {
    const inline = /^data:([\w/.+-]+);base64,(.*)$/.exec(value);
    if (inline)
      return {
        mime: inline[1],
        bytes: Uint8Array.from(atob(inline[2]), (c) => c.charCodeAt(0)),
      };
    if (!fallback) throw Error("Missing media");
    return fallback(value);
  };

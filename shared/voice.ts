// Godot exports carry recordings as separate files next to game.json instead
// of base64 inside it. Line and take `audio` fields become relative paths such
// as "vo/<line id>.<locale or default>.wav", which the runtime resolves
// against the folder game.json was loaded from.
import type { Game } from "./model.ts";

export type Read = (
  value: string,
) => Promise<{ bytes: Uint8Array; mime: string }>;

const extension = (mime: string) =>
  /ogg/.test(mime) ? "ogg" : /mpeg|mp3/.test(mime) ? "mp3" : "wav";
const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80);

export async function withVoiceFiles(game: Game, read: Read) {
  const copy = structuredClone(game);
  const files: Record<string, Uint8Array> = {};
  const done = new Map<string, string>();
  const missing: string[] = [];
  async function convert(value: string, line: string, locale: string) {
    const known = done.get(value);
    if (known) return known;
    let data;
    try {
      data = await read(value);
    } catch {
      missing.push(line);
      return undefined;
    }
    const path =
      "vo/" +
      safe(line) +
      "." +
      (safe(locale) || "default") +
      "." +
      extension(data.mime);
    files[path] = data.bytes;
    done.set(value, path);
    return path;
  }
  for (const line of copy.lines) {
    if (line.audio) line.audio = await convert(line.audio, line.id, "");
    for (const [code, take] of Object.entries(line.takes || {}))
      if (take.audio) take.audio = await convert(take.audio, line.id, code);
  }
  return { game: copy, files, missing };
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

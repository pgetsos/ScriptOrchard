// Recordings and portraits are stored on the server as media and the project
// holds "media:<id>" references (see server/media.ts). Older projects may
// still contain inline data URIs, which work as sources unchanged.
import { api, book } from "./store";
import { audioKind, godotPlays, readInline } from "../shared/voice";

const reference = /^media:([A-Za-z0-9-]{8,64})$/;
export const isMediaRef = (value?: string) => reference.test(value || "");

/** A URL for an <img> or <audio> source. */
export function mediaSrc(value?: string) {
  const id = reference.exec(value || "")?.[1];
  return id
    ? "/api/media/" + id + "?book=" + encodeURIComponent(book)
    : value || undefined;
}

/** Uploads a file to project media and returns its reference. */
export async function uploadMedia(data: Blob, title: string) {
  const file =
    data instanceof File ? data : new File([data], title, { type: data.type });
  const result = await api<{ id: string }>(
    "media?title=" + encodeURIComponent(title.slice(0, 120)),
    "POST",
    file,
  );
  return "media:" + result.id;
}

/** Fetches stored media, for exports that need the actual bytes. */
export async function mediaBytes(value: string) {
  if (!isMediaRef(value)) throw Error("Missing media");
  const src = mediaSrc(value)!;
  const r = await fetch(src, { headers: { "X-Project": book } });
  if (!r.ok) throw Error("Missing media");
  return {
    bytes: new Uint8Array(await r.arrayBuffer()),
    mime: r.headers.get("content-type") || "",
  };
}

/** A copy with media references replaced by data URIs, where reachable. */
export async function inlineMedia<T>(project: T): Promise<T> {
  const copy = structuredClone(project);
  const jobs: Promise<void>[] = [];
  const visit = (at: unknown) => {
    if (!at || typeof at !== "object") return;
    if (Array.isArray(at)) return at.forEach(visit);
    const holder = at as Record<string, unknown>;
    for (const [key, value] of Object.entries(holder)) {
      if (
        (key === "portrait" || key === "audio" || key === "cover") &&
        typeof value === "string"
      ) {
        if (isMediaRef(value))
          jobs.push(
            mediaBytes(value).then(
              async ({ bytes, mime }) => {
                holder[key] = await new Promise<string>((done, fail) => {
                  const reader = new FileReader();
                  reader.onload = () => done(String(reader.result));
                  reader.onerror = fail;
                  reader.readAsDataURL(new Blob([bytes], { type: mime }));
                });
              },
              () => {
                if (window.orchard)
                  throw Error(
                    "A recording or portrait could not be read. Check your workspace media and try again.",
                  );
              },
            ),
          );
      } else visit(value);
    }
  };
  visit(copy);
  await Promise.all(jobs);
  return copy;
}

/**
 * Encodes decoded audio as 16-bit PCM WAV, mixed down to mono. Browsers
 * record WebM or MP4, which Godot can't decode.
 */
export function encodeWav(buffer: AudioBuffer) {
  const rate = buffer.sampleRate,
    length = buffer.length,
    channels = buffer.numberOfChannels;
  const out = new DataView(new ArrayBuffer(44 + length * 2));
  const text = (at: number, s: string) =>
    [...s].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  out.setUint32(4, 36 + length * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, 1, true);
  out.setUint32(24, rate, true);
  out.setUint32(28, rate * 2, true);
  out.setUint16(32, 2, true);
  out.setUint16(34, 16, true);
  text(36, "data");
  out.setUint32(40, length * 2, true);
  const data = Array.from({ length: channels }, (_, c) =>
    buffer.getChannelData(c),
  );
  for (let i = 0; i < length; i++) {
    let sample = 0;
    for (const channel of data) sample += channel[i];
    sample = Math.max(-1, Math.min(1, sample / channels));
    out.setInt16(
      44 + i * 2,
      sample < 0 ? sample * 0x8000 : sample * 0x7fff,
      true,
    );
  }
  return new Blob([out.buffer], { type: "audio/wav" });
}

/**
 * Keeps the WAV, Ogg Vorbis and MP3 files Godot plays as they are and
 * converts anything else, such as WebM, MP4 or Opus, to WAV. The content
 * decides, because the type of a file only follows its name.
 */
export async function playableAudio(data: Blob) {
  // Studio files can hold notes before the part that names the format.
  const start = await data.slice(0, 1024 * 1024).arrayBuffer();
  if (godotPlays(new Uint8Array(start))) return data;
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await data.arrayBuffer());
    return encodeWav(decoded);
  } catch {
    throw Error("This audio format can't be read. Use WAV, OGG or MP3.");
  } finally {
    void context.close();
  }
}

/** Prepares a recording or upload for the game and stores it as media. */
export async function storeAudio(data: Blob, title: string) {
  const audio = await playableAudio(data);
  if (audio.size > 60 * 1024 * 1024)
    throw Error("Recordings are limited to 60 MiB. Use a shorter take.");
  const kind = audioKind(
    new Uint8Array(await audio.slice(0, 64).arrayBuffer()),
  );
  return uploadMedia(audio, title.replace(/\.[^.]+$/, "") + "." + kind);
}

/** Reads a recording for an export, as WAV when Godot can't play the original. */
export async function exportAudio(value: string) {
  const { bytes, mime } = await readInline(mediaBytes)(value);
  if (godotPlays(bytes)) return { bytes, mime };
  // The export names a file that cannot be converted and keeps its real type.
  const wav = await playableAudio(
    new Blob([new Uint8Array(bytes)], { type: mime }),
  ).catch(() => undefined);
  return wav
    ? { bytes: new Uint8Array(await wav.arrayBuffer()), mime: wav.type }
    : { bytes, mime };
}

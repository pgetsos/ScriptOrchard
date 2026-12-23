import policy from "../packaging/standalone/policy.json";
import { contentsOf, type Found } from "../shared/imports";
import { itemsWith, mediaItems, type MediaItem } from "../shared/mediaItems";
import { blank, type Project } from "../shared/model";
import { isNewer, leftOut, newerFile } from "../shared/newer";
import { fileTokens } from "./desktopMenu";
import { locked, unlock } from "./portable";
import { uploadMedia } from "./media";
import { api } from "./store";

export type Opened = Found & {
  /** The name of the file. */
  name: string;
  /** A portable project, as the server takes it. */
  archive?: { format: string; project: Project; media: unknown[] };
  /** Desktop can keep a portable file up to date. */
  token?: string;
  /** What uses pictures or recordings that neither the file nor the open project has. */
  missing?: MediaItem[];
  /** Reads the file again, the way the writer chose. */
  again?: (how: Choices) => Promise<Opened | undefined>;
};
/** What a writer can choose where a file can be read in several ways. */
export type Choices = Pick<Found, "headings" | "encoding">;

/**
 * Stores the pictures of a file in the open project. Each gets a new id there,
 * so the result is a copy of the project that knows them.
 */
export async function storePictures({ project, media }: Opened) {
  let text = JSON.stringify(project);
  for (const [n, { id, title, mime, data }] of media.entries()) {
    // The server takes a few of them a second.
    if (n > 200) await new Promise((done) => setTimeout(done, 300));
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const stored = await uploadMedia(new Blob([bytes], { type: mime }), title);
    text = text.replaceAll(
      "/api/media/" + id,
      stored.replace("media:", "/api/media/"),
    );
  }
  return JSON.parse(text) as Project;
}

/** Reads a chosen file, or returns nothing if it needs its passphrase first. */
export async function openFile(
  file: File,
  phrase?: string,
  how: Choices = {},
): Promise<Opened | undefined> {
  if (/\.scriptorchard$/i.test(file.name)) return openPortable(file, phrase);
  if (file.size > policy.importLimit)
    throw Error("Choose a file up to 32 MiB, or split this one.");
  const type = /\.([a-z0-9]{1,12})$/i.exec(file.name)?.[1] ?? "";
  const { headings, encoding } = how;
  const found = await api<Found>(
    "preview?" +
      new URLSearchParams({
        type,
        ...(headings ? { headings } : {}),
        ...(encoding ? { encoding } : {}),
      }),
    "POST",
    file,
  );
  const { project } = found;
  // Few files say what they are called. Their name usually does.
  if (found.kind !== "json" && project.title === blank().title)
    project.title =
      file.name.replace(/\.[^.]*$/, "").slice(0, 150) || project.title;
  return {
    ...found,
    name: file.name,
    missing: await missingItems(found),
    again: (choices) => openFile(file, undefined, { ...how, ...choices }),
  };
}
/** A project saved while the server was away only names its files. */
async function missingItems({ project, media }: Found) {
  const files = new Set(mediaItems(project).keys());
  for (const { id } of media) files.delete(id);
  if (!files.size) return [];
  for (const { id } of await api<{ id: string }[]>("media")) files.delete(id);
  return itemsWith(project, files);
}
async function openPortable(
  file: File,
  phrase?: string,
): Promise<Opened | undefined> {
  if (file.size > policy.portableLimit)
    throw Error("Choose a portable project up to 128 MiB.");
  const data = await file.arrayBuffer();
  const secure = locked(new Uint8Array(data));
  if (secure && phrase === undefined) return;
  const text = new TextDecoder().decode(
    secure ? await unlock(data, phrase!) : data,
  );
  let input;
  try {
    input = JSON.parse(text);
  } catch {
    throw Error("Unsupported portable file.");
  }
  if (isNewer(input)) throw Error(newerFile);
  if (input?.format !== "ScriptOrchard/1" || !Array.isArray(input.media))
    throw Error("Unsupported portable file.");
  const { schema } = await import("../shared/schema");
  const checked = schema.safeParse(input.project);
  if (!checked.success) throw Error("Invalid project data.");
  const { format, project, media } = input;
  return {
    kind: "portable",
    name: file.name,
    project,
    contents: contentsOf(checked.data),
    left: [],
    moved: [],
    media: [],
    lost: leftOut(project, checked.data),
    archive: { format, project, media },
    token: fileTokens.get(file),
  };
}

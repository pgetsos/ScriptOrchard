// Recordings and portraits used to be embedded in the project as base64 data
// URIs, so every autosave and every revision carried them. They now live in
// the per-project media table and the project holds "media:<id>" references.
// Ids of extracted files are content hashes, so the same file is stored once
// however many revisions or projects mention it.
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { pictureIds } from "../shared/doc.ts";
import type { Project, Scene } from "../shared/model.ts";
import { pictureKind } from "../shared/pictures.ts";

export const MEDIA_KEYS = new Set(["portrait", "audio", "cover"]);
const reference = /^media:([A-Za-z0-9-]{8,64})$/;
const quoted = /"media:([A-Za-z0-9-]{8,64})"/g;
const inline = /^data:((?:audio|image)\/[\w.+-]+);base64,([A-Za-z0-9+/=]+)$/;

export const mediaRef = (id: string) => "media:" + id;
export const mediaId = (value: unknown) =>
  typeof value === "string" ? reference.exec(value)?.[1] : undefined;

type Visit = (
  holder: Record<string, unknown>,
  key: string,
  value: string,
) => void;
/** Calls `visit` for every string stored under a media key anywhere in `value`. */
export function eachMedia(
  value: unknown,
  visit: Visit,
  skip: (part: object) => boolean = () => false,
) {
  const stack = [value];
  while (stack.length) {
    const at = stack.pop();
    if (!at || typeof at !== "object" || skip(at)) continue;
    if (Array.isArray(at)) {
      for (const item of at)
        if (item && typeof item === "object") stack.push(item);
      continue;
    }
    const holder = at as Record<string, unknown>;
    for (const key of Object.keys(holder)) {
      const item = holder[key];
      if (typeof item === "string") {
        if (MEDIA_KEYS.has(key)) visit(holder, key, item);
      } else if (item && typeof item === "object") stack.push(item);
    }
  }
}

// Frozen parts were stored before, so their media have been moved already.
export const hasInlineMedia = (project: unknown) => {
  let found = false;
  eachMedia(
    project,
    (_, __, value) => {
      if (value.startsWith("data:")) found = true;
    },
    Object.isFrozen,
  );
  return found;
};

const titles: Record<string, string> = {
  audio: "Recording",
  cover: "Cover",
  portrait: "Portrait",
};

/** Media ids under the keys above. */
export function referenced(project: unknown) {
  const ids = new Set<string>();
  eachMedia(project, (_, __, value) => {
    const id = mediaId(value);
    if (id) ids.add(id);
  });
  return ids;
}

const known = new WeakMap<Project, Set<string>>();
/** All media ids a project refers to, with images of maps and entries. */
export function mediaIds(p: Project): ReadonlySet<string> {
  const hit = known.get(p);
  if (hit) return hit;
  const found = referenced(p);
  for (const entry of p.entries) if (entry.imageId) found.add(entry.imageId);
  for (const map of p.maps ?? []) if (map.image) found.add(map.image);
  // A picture or recording that a writer may still choose, held as JSON.
  for (const { mine, theirs } of p.conflicts ?? [])
    for (const [, id] of (mine + " " + theirs).matchAll(quoted)) found.add(id);
  // Stored versions are frozen, so what they refer to can't change.
  if (Object.isFrozen(p)) known.set(p, found);
  return found;
}

const shown = new WeakMap<Scene, readonly string[]>();
/** Media ids of the pictures in the text of a scene and in its drafts. */
export function picturesIn(scene: Scene): readonly string[] {
  const hit = shown.get(scene);
  if (hit) return hit;
  const found = new Set<string>();
  for (const part of [scene, scene.tracking, ...(scene.drafts ?? [])])
    if (part?.html) for (const id of pictureIds(part.body)) found.add(id);
  const ids = [...found];
  if (Object.isFrozen(scene)) shown.set(scene, ids);
  return ids;
}
/**
 * Media ids of the pictures in all scenes, those in the trash included. A
 * scene can name a picture that isn't there, for example after it was copied
 * from another project, so nothing may depend on finding every one.
 */
export function scenePictures(p: Project) {
  const found = new Set<string>();
  const add = (scenes: Scene[]) => {
    for (const scene of scenes)
      for (const id of picturesIn(scene)) found.add(id);
  };
  for (const act of p.acts) for (const c of act.chapters) add(c.scenes);
  for (const { item } of p.trash ?? [])
    if ("chapters" in item) for (const c of item.chapters) add(c.scenes);
    else if ("scenes" in item) add(item.scenes);
    else if ("html" in item) add([item]);
  return found;
}

/**
 * Moves inline data URIs into the media table of `book` and replaces them with
 * references, in place. Returns how many values were moved.
 */
export function externalize(db: DatabaseSync, book: string, project: unknown) {
  const store = db.prepare(
    "INSERT OR IGNORE INTO media(book,id,title,mime,body) VALUES(?,?,?,?,?)",
  );
  let moved = 0;
  eachMedia(project, (holder, key, value) => {
    const match = inline.exec(value);
    if (!match) return;
    const body = Buffer.from(match[2], "base64");
    const mime = match[1] === "audio/x-wav" ? "audio/wav" : match[1];
    const id = createHash("sha256").update(body).digest("hex").slice(0, 32);
    store.run(book, id, titles[key], mime, body);
    holder[key] = mediaRef(id);
    moved++;
  });
  return moved;
}

/**
 * References under the keys above in the JSON of a project. A quotation mark
 * inside a text has a backslash before it there, so no text looks like one.
 */
const written = new RegExp(
  `media:(?<=[{,]"(?:${[...MEDIA_KEYS].join("|")})":"media:)([A-Za-z0-9-]{8,64})(?=")`,
  "g",
);
/** Bytes that are encoded at a time. A multiple of three, as base64 needs. */
const portion = 768 * 1024;

/**
 * The JSON of a project with data URIs in place of references, for
 * self-contained exports. It comes in pieces, with one file in memory at a
 * time. `repeated` tells how many bytes are there because the project names a
 * file more than once.
 */
export function selfContained(
  db: DatabaseSync,
  book: string,
  project: unknown,
) {
  const text = JSON.stringify(project);
  const measure = db.prepare(
    "SELECT length(body) AS size FROM media WHERE book=? AND id=?",
  );
  const sizes = new Map<string, number | undefined>();
  let repeated = 0;
  // One that is missing stays a reference.
  const found = [...text.matchAll(written)].filter(({ 1: id }) => {
    if (sizes.has(id)) repeated += sizes.get(id) ?? 0;
    else sizes.set(id, measure.get(book, id)?.size as number | undefined);
    return sizes.get(id) !== undefined;
  });
  async function* pieces() {
    const read = db.prepare(
      "SELECT id,mime,body FROM media WHERE book=? AND id=?",
    );
    let at = 0,
      row: ReturnType<typeof read.get>;
    for (const { 0: whole, 1: id, index } of found) {
      yield text.slice(at, index);
      at = index + whole.length;
      if (row?.id !== id) row = read.get(book, id);
      if (!row) throw Error("A file was removed during the download.");
      yield `data:${row.mime};base64,`;
      const body = row.body as Uint8Array;
      for (let from = 0; from < body.length; from += portion) {
        yield Buffer.from(
          body.buffer,
          body.byteOffset + from,
          Math.min(portion, body.length - from),
        ).toString("base64");
        // Everybody else gets a turn, also when the client takes it at once.
        await new Promise((done) => setImmediate(done));
      }
    }
    yield text.slice(at);
  }
  return { repeated, pieces };
}

/** Copies media rows between projects, e.g. for shared Codex portraits. */
export function copyMedia(
  db: DatabaseSync,
  from: string,
  to: string,
  ids: Iterable<string>,
) {
  const copy = db.prepare(
    "INSERT OR IGNORE INTO media(book,id,title,mime,body) SELECT ?,id,title,mime,body FROM media WHERE book=? AND id=?",
  );
  for (const id of ids) copy.run(to, from, id);
}

/** Detects accepted media from magic bytes. Audio is limited to formats Godot plays. */
export function sniff(data: Buffer) {
  const ascii = (from: number, to: number) => data.toString("ascii", from, to);
  const picture = pictureKind(data);
  if (picture) return picture;
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE") return "audio/wav";
  if (ascii(0, 4) === "OggS") return "audio/ogg";
  if (ascii(0, 3) === "ID3" || (data[0] === 0xff && (data[1] & 0xe6) === 0xe2))
    return "audio/mpeg";
  return "";
}

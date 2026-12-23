import { problem } from "../shared/message.ts";
import type { DatabaseSync } from "node:sqlite";
import type { Project } from "../shared/model.ts";
import { mediaIds, scenePictures } from "./media.ts";
import { schema } from "../shared/schema.ts";
import { createHash } from "node:crypto";
import { z } from "zod";
const format = "ScriptOrchard/1";
const media = z.object({
  id: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
  title: z.string().max(512),
  mime: z
    .string()
    .regex(/^(image\/(png|jpeg|gif|webp)|audio\/(wav|mpeg|ogg|webm|mp4))$/),
  data: z.base64(),
  checksum: z.string().length(64),
});
const envelope = z.object({
  format: z.literal(format),
  project: schema,
  media: z.array(media),
  // The writer knows that files are missing.
  incomplete: z.boolean().optional(),
});
/** Why there is no file, in words for the person who asked. */
export class PackError extends Error {}
const tooLarge = (limit: number) =>
  problem(
    "With its images and recordings this project is larger than {n} MiB, the most a portable file can hold. Remove files it no longer uses, or ask the owner for a backup of the workspace.",
    { n: Math.ceil(limit / 1024 / 1024) },
    PackError,
  );
const digest = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
export function pack(
  db: DatabaseSync,
  book: string,
  project: Project,
  limit: number,
) {
  const rows = db.prepare(
    "SELECT title,mime,body FROM media WHERE book=? AND id=?",
  );
  const measure = db.prepare(
    "SELECT length(body) AS size FROM media WHERE book=? AND id=?",
  );
  let total = Buffer.byteLength(JSON.stringify(project));
  const needed = mediaIds(project),
    ids: string[] = [];
  for (const id of new Set([...needed, ...scenePictures(project)])) {
    const size = measure.get(book, id)?.size;
    if (size === undefined && !needed.has(id)) continue;
    if (size === undefined)
      throw new PackError(
        "An image or recording that this project uses is missing. Choose another one in its place, or remove it there, and try again.",
      );
    total += Math.ceil(Number(size) / 3) * 4;
    ids.push(id);
  }
  // Before any file is read.
  if (total > limit) throw tooLarge(limit);
  const files = ids.map((id) => {
    const row = rows.get(book, id)!,
      bytes = row.body as Uint8Array;
    return {
      id,
      title: String(row.title),
      mime: String(row.mime),
      data: Buffer.from(bytes).toString("base64"),
      checksum: digest(bytes),
    };
  });
  const archive = JSON.stringify({ format, project, media: files });
  if (Buffer.byteLength(archive) > limit) throw tooLarge(limit);
  return archive;
}
export function unpack(input: unknown) {
  const { project, media, incomplete } = envelope.parse(input);
  const needed = new Set(mediaIds(project)),
    pictures = scenePictures(project);
  const files = media.map(({ id, title, mime, data, checksum }) => {
    const body = Buffer.from(data, "base64");
    // Each file once, and only what the project uses.
    const used = [needed.delete(id), pictures.delete(id)].some(Boolean);
    if (!used || digest(body) !== checksum) throw Error("Invalid media.");
    return { id, title, mime, body };
  });
  if (needed.size && !incomplete) throw Error("Missing media.");
  return { project, files, missing: new Set([...needed, ...pictures]) };
}

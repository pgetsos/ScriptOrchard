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
});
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
  const files = [];
  let total = Buffer.byteLength(JSON.stringify(project));
  const needed = mediaIds(project);
  for (const id of new Set([...needed, ...scenePictures(project)])) {
    const row = rows.get(book, id);
    if (!row && !needed.has(id)) continue;
    if (!row) throw Error("A linked media file is missing.");
    const bytes = row.body as Uint8Array;
    total += Math.ceil(bytes.byteLength / 3) * 4;
    if (total > limit)
      throw Error("This project exceeds the portable file limit.");
    files.push({
      id,
      title: String(row.title),
      mime: String(row.mime),
      data: Buffer.from(bytes).toString("base64"),
      checksum: digest(bytes),
    });
  }
  const archive = JSON.stringify({ format, project, media: files });
  if (Buffer.byteLength(archive) > limit)
    throw Error("This project exceeds the portable file limit.");
  return archive;
}
export function unpack(input: unknown) {
  const { project, media } = envelope.parse(input);
  const needed = new Set(mediaIds(project)),
    pictures = scenePictures(project);
  const files = media.map(({ id, title, mime, data, checksum }) => {
    const body = Buffer.from(data, "base64");
    // Each file once, and only what the project uses.
    const used = [needed.delete(id), pictures.delete(id)].some(Boolean);
    if (!used || digest(body) !== checksum) throw Error("Invalid media.");
    return { id, title, mime, body };
  });
  if (needed.size) throw Error("Missing media.");
  return { project, files };
}

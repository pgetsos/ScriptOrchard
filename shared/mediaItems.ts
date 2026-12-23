// Names the pictures and recordings of a project the way a writer knows them.
import { pictureIds } from "./doc.ts";
import { outline, type Entry, type Project, type Scene } from "./model.ts";

/** What shows or plays a stored file. */
export type MediaItem = {
  kind:
    "cover" | "portrait" | "map" | "recording" | "picture" | "edit" | "file";
  id: string;
  title: string;
};
/** Items of a project whose files the server doesn't have, the first few. */
export type MissingFiles = {
  book: string;
  title: string;
  count: number;
  items: MediaItem[];
};

const reference = /^media:([A-Za-z0-9-]{8,64})$/;

/** The item for each stored file that a project refers to. */
export function mediaItems(p: Project) {
  const found = new Map<string, MediaItem>();
  const add = (
    file: string | undefined,
    kind: MediaItem["kind"],
    { id, title }: { id: string; title: string },
  ) => {
    if (file && !found.has(file)) found.set(file, { kind, id, title });
  };
  const id = (value?: string) => reference.exec(value ?? "")?.[1];
  add(id(p.publishing?.cover), "cover", { id: "", title: "" });

  const entries: Entry[] = [...p.entries],
    scenes: Scene[] = outline(p).map((row) => row.scene);
  for (const { item } of p.trash ?? [])
    if ("chapters" in item)
      scenes.push(...item.chapters.flatMap((c) => c.scenes));
    else if ("scenes" in item) scenes.push(...item.scenes);
    else if ("html" in item) scenes.push(item);
    else if ("category" in item) entries.push(item);
  for (const e of entries) {
    add(id(e.portrait), "portrait", e);
    add(e.imageId, "portrait", e);
  }
  for (const map of p.maps ?? []) add(map.image, "map", map);
  for (const line of p.game?.lines ?? []) {
    const spoken = { id: line.id, title: line.text };
    add(id(line.audio), "recording", spoken);
    for (const take of Object.values(line.takes ?? {}))
      add(id(take.audio), "recording", spoken);
  }
  for (const scene of scenes)
    for (const part of [scene, scene.tracking, ...(scene.drafts ?? [])])
      if (part?.html)
        for (const file of pictureIds(part.body)) add(file, "picture", scene);
  for (const { id, mine, theirs } of p.conflicts ?? [])
    for (const [, file] of (mine + " " + theirs).matchAll(
      /"media:([A-Za-z0-9-]{8,64})"/g,
    ))
      add(file, "edit", { id, title: "" });
  return found;
}

/** The items that need any of these files, each once. */
export function itemsWith(p: Project, files: Iterable<string>) {
  const all = mediaItems(p),
    found = new Map<string, MediaItem>();
  for (const file of files) {
    // None may go unnoticed, even in a place that this list doesn't know.
    const item = all.get(file) ?? { kind: "file", id: file, title: "" };
    found.set(item.kind + item.id, item);
  }
  return [...found.values()];
}

/** What each kind is called in a sentence. */
// i18n
export const itemNames: Record<MediaItem["kind"], string> = {
  cover: "the cover",
  portrait: "the portrait of “{name}”",
  map: "the map “{name}”",
  recording: "the recording of “{name}”",
  picture: "a picture in “{name}”",
  edit: "an edit that waits for a decision",
  file: "a picture or recording",
};
/** The start of a long title. */
export const shortTitle = (title: string) => {
  const text = title.trim();
  return text.length > 60 ? text.slice(0, 60) + "…" : text;
};

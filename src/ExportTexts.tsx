import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { Project } from "../shared/model";
import type { Publishing } from "../shared/schema";
import { mediaSrc, uploadMedia } from "./media";
import { api, type Studio } from "./store";
import { FilePicker } from "./ui";
import { useTask } from "./useTask";
import { t } from "./i18n";

/** What the pages around the story say, and how much the project can keep. */
// i18n: 0
const texts = {
  title: ["Title", 500],
  author: ["Author", 500],
  contact: ["Name and address", 2000, 4],
  copyright: ["Copyright", 4000, 4],
  isbn: ["ISBN", 40],
  dedication: ["Dedication", 4000, 3],
  epigraph: ["Epigraph", 4000, 3],
  acknowledgements: ["Acknowledgements", 20000, 6],
  about: ["About the author", 20000, 6],
  alsoBy: ["Other books, one on each line", 4000, 4],
  credit: ["Credit, such as “Written by”", 500],
  source: ["Based on", 2000, 2],
  draft: ["Draft date", 200],
} as const satisfies Record<
  string,
  readonly [label: string, most: number, rows?: number]
>;
export type TextName = keyof typeof texts;

export const textOf = (p: Project, name: TextName) =>
  (name === "title" || name === "author" ? p[name] : p.publishing?.[name]) ??
  "";
function write(p: Project, name: TextName, value: string) {
  if (name === "title" || name === "author") p[name] = value;
  else {
    const publishing: Publishing = (p.publishing ??= {});
    if (value.trim()) publishing[name] = value;
    else delete publishing[name];
  }
}

/** One of the texts. It is saved in the project after a pause in typing. */
export function TextField({ s, name }: { s: Studio; name: TextName }) {
  const [label, most, rows] = texts[name] as readonly [string, number, number?];
  const [draft, type] = useState<string>();
  const timer = useRef(0);
  const flush = useEffectEvent(() => s.flushEdits());
  // Leaving this page keeps what was typed last.
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      flush();
    },
    [],
  );
  const field = {
    value: draft ?? textOf(s.p, name),
    maxLength: most,
    dir: "auto",
    onChange: (e: { target: { value: string } }) => {
      const { value } = e.target;
      type(value);
      s.defer("export:" + name, () => {
        s.update((p) => write(p, name, value));
        type(undefined);
      });
      clearTimeout(timer.current);
      timer.current = window.setTimeout(s.flushEdits, 600);
    },
    onBlur: () => s.flushEdits(),
  };
  return (
    <label>
      {t(label)}
      {rows ? <textarea rows={rows} {...field} /> : <input {...field} />}
    </label>
  );
}

type Item = { id: string; title: string; mime: string };
/** Names for a list. Pictures with the same name get a number. */
function named(items: Item[]) {
  const seen = new Map<string, number>();
  return items.map(({ id, title }) => {
    const n = (seen.get(title) ?? 0) + 1;
    seen.set(title, n);
    return { id, name: n > 1 ? `${title} (${n})` : title };
  });
}
/** Chooses the cover from the pictures of the project, or adds one. */
export function CoverField({ s }: { s: Studio }) {
  const [items, list] = useState<Item[]>();
  const { busy, error, run } = useTask();
  const cover = s.p.publishing?.cover ?? "";
  const load = useEffectEvent(() =>
    run(async () => {
      const all = await api<Item[]>("media");
      list(all.filter(({ mime }) => mime.startsWith("image/")));
    }),
  );
  useEffect(() => void load(), []);
  const choose = (ref: string) =>
    s.update((p) => {
      const publishing: Publishing = (p.publishing ??= {});
      if (ref) publishing.cover = ref;
      else delete publishing.cover;
    });
  const pictures = named(items ?? []),
    known = pictures.some(({ id }) => "media:" + id === cover);
  return (
    <div className="export-cover">
      {cover && <img src={mediaSrc(cover)} alt={t("The cover")} />}
      <div className="stack">
        <label>
          {t("Picture")}
          <select value={cover} onChange={(e) => choose(e.target.value)}>
            <option value="">{t("No cover")}</option>
            {cover && !known && (
              <option value={cover}>{t("Current cover")}</option>
            )}
            {pictures.map(({ id, name }) => (
              <option key={id} value={"media:" + id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <FilePicker
          label={t("Upload a cover")}
          accept="image/png,image/jpeg"
          disabled={busy}
          onFile={(file) =>
            run(async () => {
              const ref = await uploadMedia(file, file.name);
              const added = { id: ref.slice(6), title: file.name };
              list([{ ...added, mime: file.type }, ...(items ?? [])]);
              choose(ref);
            })
          }
        />
        <small>{t("PNG or JPEG, upright, about 1600 × 2400 pixels.")}</small>
        {error && <p role="alert">{error}</p>}
      </div>
    </div>
  );
}

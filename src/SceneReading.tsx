import "./figures.css";
import { useEffect, useMemo, useRef } from "react";
import type { Scene } from "../shared/model";
import { noteParts, replaceParts } from "../shared/noteParts";
import { safeBody } from "./manuscript";
import { pictureSource } from "./pictureSource";
import { t } from "./i18n";

const place = (id: string) => "reading-note-" + id,
  mention = (id: string) => "reading-mention-" + id;
function jump(id: string) {
  const target = document.getElementById(id);
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "center" });
}

/** A scene as readers see it, with its pictures and numbered footnotes. */
export function SceneReading({
  scene,
  first,
}: {
  scene: Pick<Scene, "body" | "html">;
  /** The number of its first footnote, which go on through a chapter. */
  first: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const html = useMemo(() => {
    const body = safeBody(scene);
    let n = first;
    // An address needs the project, so pictures wait for the effect below.
    return replaceParts(body, noteParts(body), ({ id }) => {
      const number = n++;
      return `<sup><button type="button" class="reading-number" id="${mention(id)}" data-note="${id}" aria-label="${t("Footnote {n}", { n: String(number) })}">${number}</button></sup>`;
    }).replace(/<img\b[^>]*>/gi, (tag) =>
      tag.replace(' src="', ' loading="lazy" data-src="'),
    );
  }, [scene, first]);
  useEffect(() => {
    let gone = false;
    for (const img of box.current!.querySelectorAll<HTMLImageElement>(
      "img[data-src]",
    ))
      void pictureSource(img.dataset.src!).then((address) => {
        if (!gone && address) img.src = address;
      });
    for (const figure of box.current!.querySelectorAll<HTMLElement>(
      "figure[data-width]",
    ))
      figure.style.setProperty("--picture-width", figure.dataset.width + "%");
    for (const number of box.current!.querySelectorAll<HTMLElement>(
      "[data-note]",
    ))
      number.onclick = () => jump(place(number.dataset.note!));
    return () => {
      gone = true;
    };
  }, [html]);
  return <div ref={box} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** The footnotes of a chapter, below its last scene. */
export function ChapterNotes({
  scenes,
}: {
  scenes: Pick<Scene, "body" | "html">[];
}) {
  const notes = useMemo(
    () =>
      scenes.flatMap((scene) => {
        const body = scene.html ? safeBody(scene) : "";
        return noteParts(body).map(({ id, html }) => ({ id, html }));
      }),
    [scenes],
  );
  if (!notes.length) return null;
  return (
    <ol className="reading-notes" aria-label={t("Footnotes")}>
      {notes.map((note, i) => (
        <li key={note.id} id={place(note.id)} tabIndex={-1}>
          <span dangerouslySetInnerHTML={{ __html: note.html }} />{" "}
          <button
            type="button"
            aria-label={t("Back to footnote {n} in the text", {
              n: String(i + 1),
            })}
            onClick={() => jump(mention(note.id))}
          >
            ↩
          </button>
        </li>
      ))}
    </ol>
  );
}

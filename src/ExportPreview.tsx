import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  hasPreview,
  type BookPreview,
  type ExportOptions,
  type PagePreview,
} from "../shared/exports";
import { loadPreview, type Preview } from "./exporting";
import { mediaSrc } from "./media";
import { noticeText } from "./fileNotices";
import type { Studio } from "./store";
import { plural, t } from "./i18n";

type Source = (id: string) => string | undefined;

/** Pages of a PDF, drawn by the server from the file it would send. */
function PrintedPages({
  pages: { sheets, width, height, pages },
  source,
}: {
  pages: PagePreview;
  source: Source;
}) {
  return (
    <ol className="export-sheets">
      {sheets.map(({ svg, pictures }, i) => (
        <li key={i} style={{ aspectRatio: `${width} / ${height}` }}>
          {pictures.map((picture, j) => (
            <img
              key={j}
              className="export-photo"
              src={source(picture.id)}
              alt=""
              loading="lazy"
              style={{
                left: (picture.x / width) * 100 + "%",
                top: (picture.y / height) * 100 + "%",
                width: (picture.width / width) * 100 + "%",
                height: (picture.height / height) * 100 + "%",
              }}
            />
          ))}
          <img
            src={"data:image/svg+xml," + encodeURIComponent(svg)}
            alt={t("Page {n} of {total}", { n: i + 1, total: pages })}
            loading="lazy"
          />
        </li>
      ))}
    </ol>
  );
}

const paper = `
:host { all: initial; display: block; color-scheme: light; background: #fff; color: #000; font: 17px/1.5 Georgia, "Source Serif 4 Variable", serif; overflow-wrap: anywhere; }
.sheet { padding: 1.5em 0 2em; }
.sheet + .sheet { border-top: 1px solid #bbb; }
body { display: block; }
`;
/**
 * The page of an e-book with its pictures in place. It is parsed as strictly
 * as reading programs do it.
 */
function bookPage(id: string, body: string, book: BookPreview, source: Source) {
  const parsed = new DOMParser().parseFromString(
    `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>${body}</body></html>`,
    "application/xhtml+xml",
  );
  const page = document.createElement("div");
  page.className = "sheet";
  page.dataset.id = id;
  if (!parsed.body) return page;
  for (const image of parsed.querySelectorAll("img")) {
    const [, name] = /^images\/(.+)\.\w+$/.exec(image.getAttribute("src")!) ?? [
      "",
      "cover",
    ];
    image.setAttribute("src", source(name) ?? "");
  }
  // Links work with the mouse. They are no stops for the Tab key.
  for (const link of parsed.querySelectorAll("a")) link.tabIndex = -1;
  const shown = document.importNode(parsed.body, true);
  shown.lang = book.language;
  shown.dir = book.rtl ? "rtl" : "ltr";
  page.append(shown);
  return page;
}
/** Goes to a note or a chapter. Nothing in a preview leaves the studio. */
function follow(e: MouseEvent) {
  const link = (e.target as Element).closest?.("a");
  if (!link) return;
  e.preventDefault();
  const address = link.getAttribute("href") ?? "",
    [, file, id] = /^(?:([\w-]+)\.xhtml)?(?:#([\w-]+))?$/.exec(address) ?? [];
  const page = file
    ? (link.getRootNode() as ShadowRoot).querySelector(
        `[data-id="${CSS.escape(file)}"]`,
      )
    : link.closest(".sheet");
  (id ? page?.querySelector("#" + CSS.escape(id)) : page)?.scrollIntoView({
    block: "center",
  });
}
/** The first chapters of an e-book, away from the styles of the studio. */
function BookPages({ book, source }: { book: BookPreview; source: Source }) {
  const host = useRef<HTMLDivElement>(null);
  const cover = source("cover");
  const draw = useEffectEvent((root: ShadowRoot) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(paper + book.css);
    root.adoptedStyleSheets = [sheet];
    root.replaceChildren(
      ...book.documents.map(({ id, body }) => bookPage(id, body, book, source)),
    );
  });
  useEffect(() => {
    const element = host.current!;
    const root = element.shadowRoot ?? element.attachShadow({ mode: "open" });
    root.addEventListener("click", follow as EventListener);
    draw(root);
    return () => root.removeEventListener("click", follow as EventListener);
  }, [book, cover]);
  return <div ref={host} className="export-book" />;
}

/** The beginning of the file that the choices make. */
export function ExportPreview({
  s,
  options,
  parts,
}: {
  s: Studio;
  options: ExportOptions;
  parts?: string[];
}) {
  const [shown, show] = useState<Preview>(),
    [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [large, enlarge] = useState(false),
    [turn, retry] = useState(0);
  const available = hasPreview(options.format),
    empty = parts?.length === 0;
  const { title, author, publishing } = s.p;
  const load = useEffectEvent(async (signal: AbortSignal) => {
    wait(true);
    try {
      await s.save();
      const next = await loadPreview(options, parts, signal);
      if (signal.aborted) return;
      show(next);
      fail("");
    } catch (e: any) {
      if (!signal.aborted) fail(t(e));
    } finally {
      if (!signal.aborted) wait(false);
    }
  });
  useEffect(() => {
    if (!available || empty) return wait(false);
    const left = new AbortController();
    // Several changes in a row need only one answer.
    const timer = setTimeout(() => void load(left.signal), 400);
    return () => {
      clearTimeout(timer);
      left.abort();
    };
  }, [available, empty, options, parts, title, author, publishing, turn]);
  const source: Source = (id) =>
    mediaSrc(id === "cover" ? publishing?.cover : "media:" + id);
  const pages =
    shown &&
    ("print" in shown
      ? { all: shown.print.pages, seen: shown.print.sheets.length }
      : { all: shown.book.count, seen: shown.book.documents.length });
  if (!available)
    return (
      <p className="export-none">
        {options.format === "word"
          ? t(
              "Word arranges the pages when it opens the file, so there is no preview.",
            )
          : t("This format has no pages, so there is no preview.")}
      </p>
    );
  if (empty)
    return (
      <p className="export-none">
        {t("Choose at least one chapter or scene to see its pages.")}
      </p>
    );
  return (
    <>
      <div className="export-preview-bar">
        <p role="status">
          {busy
            ? t("Making the preview…")
            : pages && !error
              ? pages.seen < pages.all
                ? t("The first {n} of {total} pages", {
                    n: pages.seen,
                    total: pages.all,
                  })
                : plural(pages.all, { one: "{n} page", other: "{n} pages" })
              : ""}
        </p>
        {shown && "print" in shown && (
          <button
            type="button"
            aria-pressed={large}
            onClick={() => enlarge(!large)}
          >
            {t("Large pages")}
          </button>
        )}
      </div>
      {error && (
        <div className="export-problem">
          <p role="alert">{error}</p>
          <button
            type="button"
            className="secondary"
            onClick={() => retry(turn + 1)}
          >
            {t("Try again")}
          </button>
        </div>
      )}
      {shown && !error && (
        <div
          className="export-pages"
          role="region"
          aria-label={t("Pages of the file")}
          tabIndex={0}
          data-large={large || undefined}
          data-old={busy || undefined}
        >
          {shown.notice && (
            <p className="export-notice">{noticeText(shown.notice)}</p>
          )}
          {"print" in shown ? (
            <PrintedPages pages={shown.print} source={source} />
          ) : (
            <BookPages book={shown.book} source={source} />
          )}
        </div>
      )}
    </>
  );
}

import { ChevronLeft, ChevronRight, List, MessageSquare } from "lucide-react";
import {
  Fragment,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Note } from "../shared/comments";
import type { ReadingChapter } from "../shared/reading";
import { BookComments, type Chosen } from "./BookComments";
import {
  keepPlace,
  lastPlace,
  leave,
  openTalk,
  pass,
  type Opened,
} from "./visit";
import { isNew, pointed } from "./comments";
import { bookText, type ShownNote } from "./bookText";
import { textLanguage } from "./direction";
import { shownText } from "./shownText";
import { useAbout } from "./Threads";
import { chooseSize, chooseTone, look, sizes, tones, type Tone } from "./tone";
import { ask, notify } from "./ui";
import { longDate } from "./dates";
import { plural, t } from "./i18n";

const chapterName = (chapter: ReadingChapter) =>
  chapter.title.trim() || t("Chapter {n}", { n: chapter.n });
const notesOf = (chapter: ReadingChapter) =>
  chapter.scenes.flatMap((scene) => scene.comments ?? []);
const wide = () => matchMedia("(width >= 1200px)").matches;
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
/** The number of the chapter in the address, as in #3. */
const inAddress = () => Number(/^#(\d{1,6})$/.exec(location.hash)?.[1]) || 0;

type Panel = "chapters" | "look" | "";

export function Book({ now }: { now: Opened }) {
  const { book, user } = now,
    { chapters } = book;
  const { size } = useSyncExternalStore(look.subscribe, look.get);
  const [talk] = useState(openTalk),
    about = useAbout(talk);
  const comments = user.may.includes("comment");
  const [at, open] = useState(
    () =>
      chapters.find((c) => c.n === inAddress())?.id ??
      lastPlace()?.chapter ??
      "",
  );
  // The writers may have removed the chapter while it was open.
  const index = Math.max(
      0,
      chapters.findIndex((c) => c.id === at),
    ),
    chapter = chapters[index] as ReadingChapter | undefined;
  const [panel, show] = useState<Panel>(""),
    [talking, talkAbout] = useState(false),
    [chosen, choose] = useState<Chosen | null>(null),
    [asked, count] = useState(0),
    [here, move] = useState("");
  const text = useRef<HTMLElement>(null),
    title = useRef<HTMLHeadingElement>(null);
  const all = useMemo(() => chapters.flatMap(notesOf), [chapters]);
  useEffect(() => {
    if (comments) void talk.check(all);
  }, [talk, all, comments]);

  useEffect(() => {
    document.title = book.title || t("Untitled");
  }, [book.title]);
  // The address follows the chapter, so that Back and links work.
  useEffect(() => {
    if (chapter && inAddress() !== chapter.n)
      history.replaceState(null, "", "#" + chapter.n);
  }, [chapter]);
  const turned = useRef(false);
  const turn = useEffectEvent(() => {
    const next = chapters.find((c) => c.n === inAddress());
    if (!next || next.id === chapter?.id) return;
    turned.current = true;
    open(next.id);
    choose(null);
    pointed.set(null);
    if (!wide()) show("");
  });
  useEffect(() => {
    const listen = () => turn();
    addEventListener("hashchange", listen);
    return () => removeEventListener("hashchange", listen);
  }, []);
  useLayoutEffect(() => {
    if (!turned.current) return;
    turned.current = false;
    scrollTo(0, 0);
    title.current?.focus({ preventScroll: true });
  }, [at]);

  /** The paragraphs of the open chapter, with the scene they are in. */
  const paragraphs = () =>
    [
      ...(text.current?.querySelectorAll<HTMLElement>("[data-scene]") ?? []),
    ].flatMap((scene) =>
      [...scene.children].map((element, paragraph) => ({
        element,
        paragraph,
        scene: scene.dataset.scene!,
      })),
    );
  // Back to where somebody stopped, once the text and its letters are there.
  useLayoutEffect(() => {
    const place = lastPlace();
    history.scrollRestoration = "manual";
    if (!place || place.chapter !== chapter?.id) return;
    const back = () => {
      const scene = paragraphs().filter((p) => p.scene === place.scene);
      const found = scene[Math.min(place.paragraph, scene.length - 1)];
      if (found && (found.paragraph || found.scene !== chapter.scenes[0].id))
        found.element.scrollIntoView({ block: "start" });
    };
    back();
    let moved = false;
    const stop = () => (moved = true);
    addEventListener("wheel", stop, { once: true });
    addEventListener("touchstart", stop, { once: true });
    addEventListener("keydown", stop, { once: true });
    void document.fonts?.ready.then(() => moved || back());
    // Only when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const mark = useEffectEvent(() => {
    if (!chapter) return;
    const all = paragraphs(),
      line = 90;
    let low = 0,
      high = all.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (all[middle].element.getBoundingClientRect().bottom > line)
        high = middle;
      else low = middle + 1;
    }
    const top = all[low];
    if (!top) return;
    move(top.scene);
    keepPlace({
      chapter: chapter.id,
      scene: top.scene,
      paragraph: scrollY < 20 ? 0 : top.paragraph,
    });
  });
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scrolled = () => {
      timer ??= setTimeout(() => {
        timer = undefined;
        mark();
      }, 250);
    };
    addEventListener("scroll", scrolled, { passive: true });
    addEventListener("pagehide", mark);
    return () => {
      clearTimeout(timer);
      removeEventListener("scroll", scrolled);
      removeEventListener("pagehide", mark);
    };
  }, []);
  useEffect(() => mark(), [at]);

  const selection = useSelection(text, comments);
  function comment() {
    if (!selection) return;
    // On a phone the comments would cover the passage.
    const top = getSelection()!.getRangeAt(0).getBoundingClientRect().top;
    if (top > innerHeight * 0.35 && !wide())
      scrollTo({ top: scrollY + top - innerHeight * 0.2 });
    choose(selection);
    count(asked + 1);
    talkAbout(true);
    getSelection()?.removeAllRanges();
  }
  useHighlights(text, chapter, comments, chosen, () => talkAbout(true));

  const bar = useRef<HTMLDivElement>(null);
  const leavePanel = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    if (document.querySelector("dialog[open]") || !(panel || talking)) return;
    if (panel) show("");
    else talkAbout(false);
    // Back to the button that opened it.
    bar.current
      ?.querySelector<HTMLElement>(`[data-opens="${panel || "comments"}"]`)
      ?.focus();
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent) => leavePanel(e);
    addEventListener("keydown", listen);
    return () => removeEventListener("keydown", listen);
  }, []);

  const news = comments ? all.filter((note) => isNew(note, about)).length : 0;
  const toggle = (name: Panel) => show(panel === name ? "" : name);
  return (
    <div
      className="book"
      data-chapters={panel === "chapters" || undefined}
      data-talking={(talking && comments) || undefined}
    >
      <div className="book-bar" role="banner" ref={bar}>
        <button
          data-opens="chapters"
          aria-expanded={panel === "chapters"}
          aria-controls="book-chapters"
          onClick={() => toggle("chapters")}
        >
          <List aria-hidden="true" />
          <span>{t("Chapters")}</span>
        </button>
        <strong dir="auto">{book.title || t("Untitled")}</strong>
        <button
          data-opens="look"
          aria-label={t("Text size and colours")}
          title={t("Text size and colours")}
          aria-expanded={panel === "look"}
          onClick={() => toggle("look")}
        >
          {/* not translated: letters as a sign */}
          <span aria-hidden="true">Aa</span>
        </button>
        {comments && (
          <button
            data-opens="comments"
            aria-expanded={talking}
            data-new={news > 0 || undefined}
            onClick={() => talkAbout(!talking)}
          >
            <MessageSquare aria-hidden="true" />
            <span>{t("Comments")}</span>
            {news > 0 && (
              <span className="sr-only">
                {plural(news, { one: "({n} new)", other: "({n} new)" })}
              </span>
            )}
          </button>
        )}
      </div>
      {panel === "look" && <Look close={() => show("")} />}
      {now.away && (
        <p role="status" className="book-away">
          {t("You are offline. The text may have changed since.")}
        </p>
      )}
      <nav
        id="book-chapters"
        className="book-chapters"
        aria-label={t("Chapters")}
        hidden={panel !== "chapters"}
      >
        <ol>
          {chapters.map((c, i) => {
            const notes = notesOf(c).length;
            return (
              <li key={c.id}>
                {c.act.trim() && c.act !== chapters[i - 1]?.act && (
                  <small dir="auto">{c.act}</small>
                )}
                <a
                  href={"#" + c.n}
                  aria-current={c === chapter ? "page" : undefined}
                  onClick={() => wide() || show("")}
                >
                  <span>{c.n}</span>
                  <span dir="auto">{chapterName(c)}</span>
                  {notes > 0 && (
                    <small
                      aria-label={plural(notes, {
                        one: "{n} comment",
                        other: "{n} comments",
                      })}
                    >
                      {notes}
                    </small>
                  )}
                </a>
              </li>
            );
          })}
        </ol>
        <About now={now} />
      </nav>
      <main className="book-text" ref={text} style={{ fontSize: size }}>
        {chapter ? (
          <article key={chapter.id} {...textLanguage(book)}>
            {index === 0 && (
              <div className="book-title">
                <p dir="auto">{book.title || t("Untitled")}</p>
                {book.author && <small dir="auto">{book.author}</small>}
              </div>
            )}
            <h1 ref={title} tabIndex={-1}>
              <small>{t("Chapter {n}", { n: chapter.n })}</small>
              {chapter.title.trim() && <span dir="auto">{chapter.title}</span>}
            </h1>
            <ChapterText scenes={chapter.scenes} />
          </article>
        ) : (
          <p>{t("There is nothing to read here yet.")}</p>
        )}
        <nav className="book-turn" aria-label={t("Previous and next chapter")}>
          {index > 0 && (
            <a href={"#" + chapters[index - 1].n}>
              <ChevronLeft className="mirror" aria-hidden="true" />
              <span>
                <small>{t("Previous", {}, "chapter")}</small>
                <span dir="auto">{chapterName(chapters[index - 1])}</span>
              </span>
            </a>
          )}
          {index < chapters.length - 1 && (
            <a href={"#" + chapters[index + 1].n} rel="next">
              <span>
                <small>{t("Next", {}, "chapter")}</small>
                <span dir="auto">{chapterName(chapters[index + 1])}</span>
              </span>
              <ChevronRight className="mirror" aria-hidden="true" />
            </a>
          )}
        </nav>
      </main>
      {comments && talking && chapter && (
        <BookComments
          talk={talk}
          chapter={chapter}
          here={here}
          chosen={chosen}
          asked={asked}
          rights={{
            write: user.may.includes("write"),
            lead: user.may.includes("lead"),
          }}
          drop={() => choose(null)}
          close={() => talkAbout(false)}
        />
      )}
      {comments && selection && (
        <button
          className="primary book-comment"
          // Pressing the button must not take the selection away first.
          onPointerDown={(e) => e.preventDefault()}
          onClick={comment}
        >
          <MessageSquare aria-hidden="true" />
          {t("Comment on this passage")}
        </button>
      )}
    </div>
  );
}

/** The scenes of a chapter, and its footnotes below them. */
function ChapterText({ scenes }: { scenes: ReadingChapter["scenes"] }) {
  const box = useRef<HTMLDivElement>(null);
  const [notes, list] = useState<ShownNote[]>([]);
  const drawn = useRef(
    new WeakMap<Element, { key: string; notes: ShownNote[] }>(),
  );
  useLayoutEffect(() => {
    const all: ShownNote[] = [];
    const places = box.current!.querySelectorAll("[data-scene]");
    scenes.forEach(({ body, html }, i) => {
      const first = all.length + 1,
        key = JSON.stringify([first, html, body]);
      let shown = drawn.current.get(places[i]);
      // A new comment changes a scene, too. It must not redraw the text that
      // somebody is about to select.
      if (shown?.key !== key) {
        const { text, notes } = bookText({ body, html }, pass(), first);
        places[i].replaceChildren(text);
        drawn.current.set(places[i], (shown = { key, notes }));
      }
      all.push(...shown.notes);
    });
    list(all);
  }, [scenes]);
  const jump = (id: string) => {
    const target = document.getElementById(id);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
  };
  useEffect(() => {
    const root = box.current!;
    const follow = (e: MouseEvent) => {
      const number = (e.target as Element).closest<HTMLElement>("[data-note]");
      if (number) jump("note-" + number.dataset.note);
    };
    root.addEventListener("click", follow);
    return () => root.removeEventListener("click", follow);
  }, []);
  return (
    <>
      <div ref={box}>
        {scenes.map(({ id }, i) => (
          <Fragment key={id}>
            {i > 0 && (
              <p className="book-break" role="separator">
                <span aria-hidden="true">⁂</span>
              </p>
            )}
            <div data-scene={id} />
          </Fragment>
        ))}
      </div>
      {notes.length > 0 && (
        <ol className="book-notes" aria-label={t("Footnotes")}>
          {notes.map((note) => (
            <li key={note.id} id={"note-" + note.id} tabIndex={-1}>
              <span
                dir="auto"
                dangerouslySetInnerHTML={{ __html: note.html }}
              />{" "}
              <button
                type="button"
                aria-label={t("Back to footnote {n} in the text", {
                  n: note.n,
                })}
                onClick={() => jump("mention-" + note.id)}
              >
                ↩
              </button>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

// i18n
const names: Record<Tone, string> = {
  Device: "Same as device",
  Paper: "Paper",
  Midnight: "Midnight",
  Forest: "Forest",
};
function Look({ close }: { close: () => void }) {
  const { size, tone } = useSyncExternalStore(look.subscribe, look.get);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>("button, input")?.focus();
    const outside = (e: PointerEvent) => {
      const target = e.target as Element;
      if (!box.current?.contains(target) && !target.closest(".book-bar"))
        close();
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [close]);
  return (
    <div
      className="book-look"
      ref={box}
      role="group"
      aria-label={t("Text size and colours")}
    >
      <div>
        <button
          dir="ltr"
          aria-label={t("Smaller text")}
          disabled={size <= sizes.least}
          onClick={() => chooseSize(size - 1)}
        >
          {/* not translated: a sign */}
          A−
        </button>
        <output aria-label={t("Text size")}>{size}</output>
        <button
          dir="ltr"
          aria-label={t("Larger text")}
          disabled={size >= sizes.most}
          onClick={() => chooseSize(size + 1)}
        >
          {/* not translated: a sign */}
          A+
        </button>
      </div>
      <fieldset>
        <legend className="sr-only">{t("Colours")}</legend>
        {tones.map((name) => (
          <label key={name}>
            <input
              type="radio"
              name="tone"
              checked={tone === name}
              onChange={() => chooseTone(name)}
            />
            {t(names[name])}
          </label>
        ))}
      </fieldset>
    </div>
  );
}

/** Who is reading, and until when. */
function About({ now: { user, expires } }: { now: Opened }) {
  if (!expires) return <a href="/">{t("Go to the workspace")}</a>;
  return (
    <div className="book-about">
      <small dir="auto">
        {t("You are reading as {name}.", { name: user.name })}
      </small>
      <small>
        {t("Your link works until {day}.", { day: longDate(expires) })}
      </small>
      <button
        onClick={async () => {
          if (
            !(await ask({
              title: t("Forget this link here?"),
              body: t(
                "This browser forgets the link and where you stopped reading. Your comments stay. You can open the link again later.",
              ),
              confirm: t("Forget link"),
            }))
          )
            return;
          await leave().catch(() =>
            notify(t("Couldn’t reach the server. Try again in a moment."), {
              tone: "error",
            }),
          );
        }}
      >
        {t("Forget this link here")}
      </button>
    </div>
  );
}

/** What is selected in the text, for a comment about it. */
function useSelection(
  text: { current: HTMLElement | null },
  allowed: boolean,
): Chosen | null {
  const [found, find] = useState<Chosen | null>(null);
  useEffect(() => {
    if (!allowed) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function look() {
      const selection = getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) return find(null);
      const range = selection.getRangeAt(0);
      // A selection over several scenes is about the first of them.
      const scene = [
        ...(text.current?.querySelectorAll<HTMLElement>("[data-scene]") ?? []),
      ].find((x) => range.intersectsNode(x) && shownText(x).selected(range));
      const passage = scene && shownText(scene).selected(range);
      find(passage ? { scene: scene.dataset.scene!, ...passage } : null);
    }
    const changed = () => {
      clearTimeout(timer);
      timer = setTimeout(look, 120);
    };
    document.addEventListener("selectionchange", changed);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("selectionchange", changed);
    };
  }, [text, allowed]);
  return found;
}

/**
 * Marks the passages that comments are about, without touching the text: the
 * browser paints them, where it can. A click on one shows its comment, and a
 * comment that somebody chose in the list is scrolled to.
 */
function useHighlights(
  text: { current: HTMLElement | null },
  chapter: ReadingChapter | undefined,
  allowed: boolean,
  chosen: Chosen | null,
  open: () => void,
) {
  const point = useSyncExternalStore(pointed.subscribe, pointed.get);
  const ranges = useRef(new Map<string, Range>());
  useEffect(() => {
    const found = new Map<string, Range>();
    ranges.current = found;
    if (!allowed || !chapter) return;
    let about: Range | undefined;
    for (const { id, comments = [] } of chapter.scenes) {
      const mine = chosen?.scene === id ? chosen : undefined;
      const quoted = comments.filter((note: Note) => note.quote);
      if (!quoted.length && !mine) continue;
      const root = text.current?.querySelector(
        `[data-scene="${CSS.escape(id)}"]`,
      );
      if (!root) continue;
      const shown = shownText(root);
      for (const note of quoted) {
        const range = shown.find(note);
        if (range) found.set(note.id, range);
      }
      if (mine) about = shown.find(mine);
    }
    if (!CSS.highlights) return;
    CSS.highlights.set("commented", new Highlight(...found.values()));
    const current = [found.get(point?.id ?? ""), about].filter((x) => !!x);
    CSS.highlights.set("current-comment", new Highlight(...current));
    return () => {
      CSS.highlights.delete("commented");
      CSS.highlights.delete("current-comment");
    };
  }, [text, chapter, allowed, chosen, point]);
  useEffect(() => {
    if (point?.from !== "list") return;
    const box = ranges.current.get(point.id)?.getBoundingClientRect();
    if (box)
      scrollTo({
        top: scrollY + box.top - innerHeight * 0.25,
        behavior: calm() ? "auto" : "smooth",
      });
  }, [point]);
  const clicked = useEffectEvent((e: MouseEvent) => {
    if (!getSelection()?.isCollapsed) return;
    const { clientX: x, clientY: y } = e;
    for (const [id, range] of ranges.current)
      for (const box of range.getClientRects())
        if (
          x >= box.left &&
          x <= box.right &&
          y >= box.top &&
          y <= box.bottom
        ) {
          open();
          return pointed.set({ id, from: "text" });
        }
  });
  useEffect(() => {
    const root = text.current;
    const listen = (e: MouseEvent) => clicked(e);
    root?.addEventListener("click", listen);
    return () => root?.removeEventListener("click", listen);
  }, [text]);
}

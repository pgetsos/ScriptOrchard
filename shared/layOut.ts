import { inlineText, toHtml, type Block, type Inline } from "./doc.ts";
import { markFor, placeMarks } from "./marks.ts";
import { id, newAct, newChapter, newScene, type Project } from "./model.ts";
import { scriptBlocks, type Element } from "./script.ts";

/** What a note in a script says about itself, beside its words. */
export type NoteSource = {
  author: string;
  /** The words it is about. */
  quote?: string;
  /** The first piece of these words, as the element before it holds them. */
  at?: Inline;
};

/**
 * Sorts the elements of a screenplay into acts, chapters and scenes: a section
 * of the first level is an act, one of the second a chapter, and any other or
 * a heading starts a scene. Notes become comments. The project has to be new.
 */
export function layOut(
  p: Project,
  elements: Element[],
  about: (note: Element) => NoteSource,
) {
  let act = p.acts[0],
    chapter = act.chapters[0],
    scene = chapter.scenes[0],
    lines: Element[] = [],
    // Where the comments of this scene belong, by the words they are about.
    places = new Map<Inline, number[]>(),
    // What the current act, chapter and scene already hold.
    actUsed = false,
    chapterUsed = false,
    sceneUsed = false,
    named = false;
  /** Finds where the words of each comment are, now that all are in place. */
  function placed(blocks: Block[]) {
    const marked = blocks.map((block) =>
      block.type === "paragraph"
        ? {
            ...block,
            inline: block.inline.flatMap((part) => [
              ...(places.get(part) ?? []).map((n) => ({
                text: markFor(String(n)),
              })),
              part,
            ]),
          }
        : block,
    );
    return placeMarks(marked, (n, at) => {
      scene.comments![Number(n)].from = at;
      return undefined;
    });
  }
  function flush() {
    if (lines.length) {
      const blocks = scriptBlocks(lines);
      scene.body = toHtml(places.size ? placed(blocks) : blocks);
      scene.html = true;
      lines = [];
    }
    places = new Map();
  }
  function next() {
    flush();
    if (sceneUsed) {
      scene = newScene();
      chapter.scenes.push(scene);
    }
    sceneUsed = true;
  }
  for (const element of elements) {
    const { inline } = element;
    let { kind } = element;
    // Nothing this long is a title, whatever its marks say.
    if (
      (kind === "section" || kind === "heading") &&
      inlineText(inline).length > 2000
    )
      kind = "action";
    const text = () => inlineText(inline, " ").trim();
    if (kind === "section" && element.level! < 3) {
      flush();
      if (element.level === 1) {
        if (actUsed || chapterUsed || sceneUsed) {
          act = newAct();
          p.acts.push(act);
        }
        act.title = text();
        actUsed = true;
        chapterUsed = false;
        chapter = act.chapters[0];
      } else {
        if (chapterUsed || sceneUsed) {
          chapter = newChapter();
          act.chapters.push(chapter);
        }
        chapter.title = text();
        chapterUsed = true;
      }
      scene = chapter.scenes[0];
      sceneUsed = named = false;
    } else if (kind === "section") {
      next();
      scene.title = text();
      named = true;
    } else if (kind === "heading" && !(named && !lines.length)) {
      next();
      scene.title = text();
      named = false;
    } else if (kind === "synopsis") {
      scene.summary += (scene.summary ? "\n" : "") + text();
    } else if (kind === "note") {
      const { author, quote = "", at } = about(element);
      const comments = (scene.comments ??= []);
      if (at) {
        const here = places.get(at);
        if (here) here.push(comments.length);
        else places.set(at, [comments.length]);
      }
      comments.push({
        id: id(),
        quote,
        body: inlineText(inline),
        author,
        from: 0,
        resolved: false,
      });
    } else {
      lines.push(kind === element.kind ? element : { kind, inline });
      sceneUsed = true;
      named = false;
    }
  }
  flush();
}

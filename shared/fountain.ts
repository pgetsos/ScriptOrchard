import {
  blank,
  newAct,
  newChapter,
  newScene,
  type Project,
  type Scene,
} from "./model.ts";
export function fromFountain(raw: string) {
  if (raw.length > 16000000)
    throw Error("Screenplay exceeds 16 million characters.");
  const p = blank();
  let act = p.acts[0],
    chapter = act.chapters[0],
    scene = chapter.scenes[0];
  let lines: string[] = [],
    started = false,
    header = true;
  function flush() {
    scene.body = lines.join("\n").trim();
    lines = [];
  }
  for (const v of raw
    .replace(/^\uFEFF/, "")
    .replace(/\r/g, "")
    .split("\n")) {
    if (
      header &&
      /^(Title|Authors?|Credit|Draft date|Contact|Source):/i.test(v)
    ) {
      if (/^Title:/i.test(v)) p.title = v.slice(6).trim();
      if (/^Authors?:/i.test(v)) p.author = v.slice(v.indexOf(":") + 1).trim();
      continue;
    }
    if (v.trim()) header = false;
    if (/^#{1,2}\s/.test(v)) {
      flush();
      if (v.startsWith("##")) {
        if (chapter.title || started) {
          chapter = newChapter();
          act.chapters.push(chapter);
        }
        chapter.title = v.slice(2).trim();
      } else {
        if (act.title || chapter.title || started) {
          act = newAct();
          p.acts.push(act);
        }
        act.title = v.slice(1).trim();
        chapter = act.chapters[0];
      }
      scene = chapter.scenes[0];
      started = false;
      continue;
    }
    if (/^(?:\.[^.]|(?:INT\.?\/EXT|INT|EXT|I\/E|EST)\.?\s)/i.test(v)) {
      flush();
      if (started) {
        scene = newScene();
        chapter.scenes.push(scene);
      }
      scene.title = v.replace(/^\./, "").trim();
      started = true;
    } else if (/^= /.test(v)) {
      scene.summary = v.slice(2);
      started = true;
    } else {
      if (v.trim()) started = true;
      lines.push(v);
    }
  }
  flush();
  return p;
}
export function fountain(p: Project, plain: (s: Scene) => string) {
  const out = ["Title: " + p.title, "Author: " + p.author, ""];
  for (const [ai, a] of p.acts.entries()) {
    out.push("# " + (a.title || "Act " + (ai + 1)), "");
    for (const [ci, c] of a.chapters.entries()) {
      out.push("## " + (c.title || "Chapter " + (ci + 1)), "");
      for (const [si, s] of c.scenes.entries()) {
        const title = s.title || "Scene " + (si + 1);
        out.push((/^(INT|EXT|I\/E|EST)[. ]/i.test(title) ? "" : ".") + title);
        if (s.summary) out.push("= " + s.summary.replace(/\n/g, " "));
        out.push("", plain(s), "");
      }
    }
  }
  return out.join("\n");
}

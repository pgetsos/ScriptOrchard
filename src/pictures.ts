import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection, Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import {
  foreignPicture,
  pictureKind,
  readPicture,
  type PictureKind,
} from "../shared/pictures";
import { openPicture } from "./figure";
import { movesOf } from "./changedText";
import { book } from "./store";
import { notify } from "./ui";
import { plural, t } from "./i18n";

// Files become pictures of a scene here. Until a file is stored on the server
// only a sign stands in its place, drawn and never part of the text.

const megabyte = 1024 * 1024;
/** The longest side a page or a screen needs, in pixels. */
const longest = 2400;
const heavy = 3 * megabyte,
  most = { file: 150 * megabyte, moving: 25 * megabyte };

type Ready = {
  data: Blob;
  width: number;
  height: number;
  /** What the writer should know about this picture. */
  remark?: string;
};

const nameOf = (file: File) => file.name || t("Picture");
const encode = (canvas: HTMLCanvasElement, type: string) =>
  new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.86));
function hasHoles(context: CanvasRenderingContext2D) {
  const { width, height } = context.canvas;
  const { data } = context.getImageData(0, 0, width, height);
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return true;
  return false;
}
/** Draws a picture again, no larger than needed. That drops every note in it. */
async function redrawn(image: ImageBitmap, kind: PictureKind) {
  const ratio = Math.min(1, longest / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * ratio));
  canvas.height = Math.max(1, Math.round(image.height * ratio));
  const context = canvas.getContext("2d");
  if (!context) return;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const size = { width: canvas.width, height: canvas.height };
  const photo = await encode(canvas, "image/jpeg");
  if (kind !== "image/jpeg") {
    // Drawings and maps stay sharp, and transparent parts transparent. A photo
    // that came as WebP would become many times larger.
    const data = await encode(canvas, "image/png");
    const fine =
      data &&
      data.size < heavy &&
      !(kind === "image/webp" && photo && data.size > photo.size * 4);
    if (data && (fine || hasHoles(context))) return { data, ...size };
  }
  return photo ? { data: photo, ...size } : undefined;
}

/** What is sent of a file: a real picture, small enough, without notes in it. */
export async function prepare(file: File): Promise<Ready> {
  if (file.size > most.file)
    throw Error("This file is larger than 150 MB. Use a smaller picture.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = pictureKind(bytes);
  if (!kind) throw Error(foreignPicture(bytes));
  const facts = readPicture(bytes);
  // Drawing would keep only the first frame.
  if (facts?.moving) {
    if (facts.clean.length > most.moving)
      throw Error("An animated picture can have 25 MB. Use a smaller one.");
    return {
      ...ready(facts.clean, facts),
      remark:
        kind === "image/gif"
          ? t(
              "“{name}” moves on screen and in EPUB and Word files. A PDF can’t show it.",
              { name: nameOf(file) },
            )
          : t(
              "“{name}” moves on screen and in EPUB files. Word files and PDFs can’t show it.",
              { name: nameOf(file) },
            ),
    };
  }
  const image = await createImageBitmap(
    new Blob([bytes], { type: kind }),
  ).catch(() => {
    throw Error("This picture is damaged, or too large to open.");
  });
  try {
    const { width, height } = image;
    // Word files and PDFs show PNG and JPEG, so other kinds become one of them.
    const common = kind === "image/jpeg" || kind === "image/png";
    const fits =
      facts &&
      common &&
      Math.max(width, height) <= longest &&
      facts.clean.length <= heavy &&
      (kind === "image/jpeg" || facts.orientation === 1);
    const drawn = fits ? undefined : await redrawn(image, kind);
    if (
      drawn &&
      (!facts ||
        !common ||
        drawn.data.size < facts.clean.length ||
        drawn.width < width)
    )
      return drawn;
    if (!facts) throw Error("This picture can’t be read. Save it again first.");
    return ready(facts.clean, { width, height });
  } finally {
    image.close();
  }
}
const ready = (
  bytes: Uint8Array,
  { width, height }: { width: number; height: number },
): Ready => ({
  data: new Blob([bytes as Uint8Array<ArrayBuffer>]),
  width,
  height,
});

/** No connection, which passes. */
class Offline extends Error {}
/** Sends a picture. Gives its id. */
function send(
  data: Blob,
  title: string,
  signal: AbortSignal,
  progress: (part: number) => void,
) {
  return new Promise<string>((done, fail) => {
    const request = new XMLHttpRequest();
    request.open(
      "POST",
      "/api/media?title=" + encodeURIComponent(title.slice(0, 120)),
    );
    request.setRequestHeader("X-Writer", "1");
    request.setRequestHeader("X-Project", book);
    request.setRequestHeader("Content-Type", "application/octet-stream");
    request.upload.onprogress = (e) => progress(e.loaded / (e.total || 1));
    request.onerror = () => fail(new Offline());
    request.onabort = () => fail(Error("Cancelled"));
    request.onload = () => {
      let reply: { id?: string; error?: string } = {};
      try {
        reply = JSON.parse(request.responseText);
      } catch {}
      if (request.status === 200 && reply.id) done(reply.id);
      else if ([0, 502, 503, 504].includes(request.status)) fail(new Offline());
      else if (request.status === 401) fail(Error("Sign in to continue."));
      else fail(Error(reply.error ?? "The server didn’t take the picture."));
    };
    signal.addEventListener("abort", () => request.abort());
    request.send(data);
  });
}

class Upload {
  dom = document.createElement("div");
  readonly file: File;
  readonly name: string;
  private stop = new AbortController();
  private text = document.createElement("span");
  private bar = document.createElement("progress");
  constructor(file: File) {
    this.file = file;
    this.name = nameOf(file);
    this.dom.className = "picture-upload";
    this.dom.contentEditable = "false";
    this.text.setAttribute("role", "status");
    this.bar.max = 1;
    this.bar.setAttribute(
      "aria-label",
      t("Upload of {name}", { name: this.name }),
    );
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = t("Cancel");
    cancel.setAttribute(
      "aria-label",
      t("Cancel upload of {name}", { name: this.name }),
    );
    cancel.onclick = () => this.cancel();
    this.dom.append(this.text, this.bar, cancel);
    this.say(t("Preparing “{name}”", { name: this.name }));
  }
  cancel() {
    this.stop.abort();
  }
  get cancelled() {
    return this.stop.signal.aborted;
  }
  private say(what: string) {
    this.text.textContent = what;
  }
  /** Prepares and sends the file, also when that takes until tomorrow. */
  async run() {
    const { signal } = this.stop;
    const picture = await prepare(this.file);
    for (;;) {
      signal.throwIfAborted();
      this.say(t("Uploading “{name}”", { name: this.name }));
      try {
        const id = await send(picture.data, this.name, signal, (part) => {
          this.bar.value = part;
        });
        return { ...picture, src: "/api/media/" + id };
      } catch (e) {
        if (!(e instanceof Offline)) throw e;
      }
      this.say(
        t("“{name}” is added when you are online again.", { name: this.name }),
      );
      this.bar.removeAttribute("value");
      await connection(signal);
    }
  }
}
/** Waits until trying again makes sense. */
const connection = (signal: AbortSignal) =>
  new Promise<void>((done, fail) => {
    const wake = () => {
      clearTimeout(timer);
      removeEventListener("online", wake);
      signal.removeEventListener("abort", stop);
      done();
    };
    const stop = () => {
      wake();
      fail(signal.reason);
    };
    const timer = setTimeout(wake, 20_000);
    addEventListener("online", wake);
    signal.addEventListener("abort", stop);
  });

const key = new PluginKey<DecorationSet>("uploads");
type Change = { add?: { at: number; uploads: Upload[] }; done?: Upload };
/** Keeps the places of uploads while the text around them changes. */
const places = () =>
  new Plugin<DecorationSet>({
    key,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, set) {
        let next = tr.docChanged ? set.map(movesOf(tr), tr.doc) : set;
        const { add, done } = (tr.getMeta(key) ?? {}) as Change;
        if (add)
          next = next.add(
            tr.doc,
            add.uploads.map((upload) =>
              Decoration.widget(add.at, upload.dom, {
                upload,
                key: upload.name + Math.random(),
                stopEvent: () => true,
                ignoreSelection: true,
              }),
            ),
          );
        if (done)
          next = next.remove(
            next.find(undefined, undefined, (x) => x.upload === done),
          );
        return next;
      },
    },
    props: { decorations: (state) => key.getState(state) },
  });

/** The nearest place around a position where a picture can stand. */
function roomNear(doc: PMNode, at: number) {
  const $at = doc.resolve(Math.max(0, Math.min(at, doc.content.size)));
  const { figure } = doc.type.schema.nodes;
  for (let depth = $at.depth; depth >= 0; depth--) {
    const parent = $at.node(depth);
    if (parent.isTextblock) continue;
    if (depth === $at.depth) {
      if (parent.canReplaceWith($at.index(), $at.index(), figure))
        return $at.pos;
      continue;
    }
    const index = $at.index(depth),
      child = parent.child(index);
    // At the start of a line the picture goes above it.
    const before =
      child.isTextblock &&
      child.type.name !== "figure" &&
      !$at.parentOffset &&
      parent.canReplaceWith(index, index, figure);
    if (before) return $at.before(depth + 1);
    if (parent.canReplaceWith(index + 1, index + 1, figure))
      return $at.after(depth + 1);
  }
  return doc.content.size;
}

const active = new Map<Editor, Set<Upload>>();
const guard = (e: BeforeUnloadEvent) => e.preventDefault();
function track(editor: Editor, uploads: Upload[]) {
  const mine = active.get(editor) ?? new Set();
  if (!active.has(editor)) {
    active.set(editor, mine);
    editor.on("destroy", () => {
      active.delete(editor);
      if (!mine.size) return;
      const names = [...mine]
        .map((x) => t("“{title}”", { title: x.name }))
        .join(", ");
      for (const upload of mine) upload.cancel();
      notify(
        plural(
          mine.size,
          {
            one: "{names} was not added, because the scene was closed before the upload ended.",
            other:
              "{names} were not added, because the scene was closed before the upload ended.",
          },
          { names },
        ),
        { tone: "error", seconds: 12 },
      );
    });
  }
  for (const upload of uploads) mine.add(upload);
  addEventListener("beforeunload", guard);
  return (upload: Upload) => {
    mine.delete(upload);
    if (![...active.values()].some((x) => x.size))
      removeEventListener("beforeunload", guard);
  };
}

/** Adds files to the text at a place, one after the other. */
export async function addPictures(editor: Editor, files: File[], at: number) {
  if (!files.length || !editor.isEditable) return;
  if (files.length > 20)
    notify(t("Add up to 20 pictures at a time. The first 20 are uploaded."));
  const uploads = files.slice(0, 20).map((file) => new Upload(file));
  if (!key.getState(editor.state)) editor.registerPlugin(places());
  const finished = track(editor, uploads);
  const send = (change: Change) =>
    editor.view.dispatch(
      editor.state.tr.setMeta(key, change).setMeta("addToHistory", false),
    );
  send({ add: { at: roomNear(editor.state.doc, at), uploads } });
  // Someone who writes on is not interrupted with questions.
  let busy: boolean = false,
    added = 0;
  const moved = () => (busy = true);
  editor.on("selectionUpdate", moved);
  editor.on("update", moved);
  for (const upload of uploads) {
    try {
      const { src, width, height, remark } = await upload.run();
      if (editor.isDestroyed) return;
      const { state, view } = editor;
      const [place] =
        key
          .getState(state)
          ?.find(undefined, undefined, (x) => x.upload === upload) ?? [];
      // The text around it was deleted meanwhile, so it goes to the caret.
      const pos = roomNear(state.doc, place?.from ?? state.selection.to);
      const { schema } = state;
      const figure = schema.nodes.figure.create(
        { src, width, height },
        schema.nodes.figureCaption.create(),
      );
      const { tr } = state;
      closeHistory(tr).insert(pos, figure).setMeta(key, { done: upload });
      const quiet = !busy && uploads.length === 1;
      if (quiet) tr.setSelection(NodeSelection.create(tr.doc, pos));
      const before: boolean = busy;
      view.dispatch(tr);
      busy = before;
      added++;
      if (remark) notify(remark, { seconds: 12 });
      if (quiet) openPicture(view, pos);
    } catch (e: any) {
      if (editor.isDestroyed) return;
      send({ done: upload });
      if (!upload.cancelled)
        notify(
          t("“{name}” was not added.", { name: upload.name }) + " " + t(e),
          {
            tone: "error",
            seconds: 14,
          },
        );
    } finally {
      finished(upload);
    }
  }
  editor.off("selectionUpdate", moved);
  editor.off("update", moved);
  if (added > 1)
    notify(
      t(
        "{n} pictures added. Describe each one for people who can’t see them.",
        { n: added },
      ),
    );
}

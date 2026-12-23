import { DOMSerializer, type Fragment, type Schema } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { pictureId } from "../shared/doc";
import { plural, t } from "./i18n";
import { api, book } from "./store";
import { notify } from "./ui";

// Pictures on their way into and out of a scene: files that are pasted or
// dropped, and text with pictures that is copied, also from other projects.

/** Asks for these files at a place in the text. */
export const askFiles = "orchard:files";
export type Files = { files: File[]; at: number };
export function takeFiles(view: EditorView, files: File[], at: number) {
  view.dom.dispatchEvent(
    new CustomEvent<Files>(askFiles, { detail: { files, at } }),
  );
}
/** Opens the file dialog of the browser. Needs a press on a button. */
export function chooseFiles(view: EditorView) {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.accept = "image/png,image/jpeg,image/gif,image/webp";
  input.onchange = () =>
    takeFiles(view, [...(input.files ?? [])], view.state.selection.to);
  input.click();
}

/** The project a copied picture is from, and its id. */
function origin(src: string) {
  let url: URL;
  try {
    url = new URL(src, location.origin);
  } catch {
    return;
  }
  const id = pictureId(url.pathname);
  if (url.origin !== location.origin || !id) return;
  return { id, from: url.searchParams.get("book") ?? book };
}

/** Copied text names the project of its pictures, which a scene doesn't. */
class CopySerializer extends DOMSerializer {
  static of(schema: Schema) {
    const { nodes, marks } = DOMSerializer.fromSchema(schema);
    return new CopySerializer(nodes, marks);
  }
  serializeFragment(
    content: Fragment,
    options?: { document?: Document },
    target?: HTMLElement | DocumentFragment,
  ) {
    const out = super.serializeFragment(content, options, target);
    if (!target)
      for (const img of (out as DocumentFragment).querySelectorAll(
        "figure > img",
      ))
        img.setAttribute(
          "src",
          location.origin +
            img.getAttribute("src") +
            "?book=" +
            encodeURIComponent(book),
        );
    return out;
  }
}

/** The ids of the pictures in a text, with their places. */
function placed(view: EditorView) {
  const places: { pos: number; size: number; id: string }[] = [];
  view.state.doc.descendants((node, pos) => {
    const id =
      node.type.name === "figure" ? pictureId(node.attrs.src) : undefined;
    if (id) places.push({ pos, size: node.nodeSize, id });
    return !node.isTextblock;
  });
  return places;
}
/**
 * Copies pictures of another project, or takes them out of the text again.
 * Those in `here` were in it before, so they stay in any case.
 */
async function fetchPictures(
  view: EditorView,
  from: string,
  ids: string[],
  here: ReadonlySet<string>,
) {
  let copied: string[] = [],
    reason = t("Pictures of another project need a connection.");
  if (navigator.onLine)
    try {
      ({ copied } = await api<{ copied: string[] }>("media/copy", "POST", {
        from,
        ids,
      }));
      reason = t("They are no longer in the other project.");
    } catch (e: any) {
      reason = t(e);
    }
  const lost = new Set(
    ids.filter((id) => !copied.includes(id) && !here.has(id)),
  );
  if (!view.isDestroyed) {
    const places = placed(view).filter(({ id }) => ids.includes(id));
    const { tr } = view.state;
    for (const { pos, size, id } of places.reverse())
      if (lost.has(id)) tr.delete(pos, pos + size);
      else view.nodeDOM(pos)?.dispatchEvent(new CustomEvent("orchard:arrived"));
    if (tr.docChanged) view.dispatch(tr);
  }
  if (lost.size)
    notify(
      plural(lost.size, {
        one: "A picture was left out.",
        other: "{n} pictures were left out.",
      }) +
        " " +
        reason,
      { tone: "error", seconds: 12 },
    );
}

/** What pasted HTML has besides text: our pictures and those of others. */
function readPasted(html: string) {
  const page = new DOMParser().parseFromString(html, "text/html");
  const wanted = new Map<string, Set<string>>();
  let foreign = 0;
  for (const img of page.querySelectorAll("img")) {
    const found = origin(img.getAttribute("src") ?? "");
    if (!found) foreign++;
    else if (found.from !== book)
      wanted.set(
        found.from,
        (wanted.get(found.from) ?? new Set()).add(found.id),
      );
  }
  return { wanted, foreign, text: !!page.body.textContent?.trim() };
}
const picturesOf = (data: DataTransfer | null) =>
  [...(data?.files ?? [])].filter(
    // Without a type the content decides, which happens later.
    (file) => !file.type || file.type.startsWith("image/"),
  );

export const figurePaste = (schema: Schema) =>
  new Plugin({
    props: {
      clipboardSerializer: CopySerializer.of(schema),
      handlePaste(view, event) {
        const files = picturesOf(event.clipboardData);
        if (!files.length || !view.editable) return false;
        const html = event.clipboardData?.getData("text/html") ?? "";
        // Office programs add a picture of the text that is copied. Browsers
        // add the file of a picture to a link to it.
        if (html && readPasted(html).text) return false;
        takeFiles(view, files, view.state.selection.to);
        return true;
      },
      handleDrop(view, event, _slice, moved) {
        const files = moved ? [] : picturesOf(event.dataTransfer);
        if (!files.length || !view.editable) return false;
        const at = view.posAtCoords({
          left: event.clientX,
          top: event.clientY,
        });
        event.preventDefault();
        takeFiles(view, files, at?.pos ?? view.state.selection.to);
        return true;
      },
      transformPastedHTML(html, view) {
        if (!/<img/i.test(html)) return html;
        const { wanted, foreign } = readPasted(html);
        const here = new Set(placed(view).map(({ id }) => id));
        for (const [from, ids] of wanted)
          // Once the text is in place.
          setTimeout(() => void fetchPictures(view, from, [...ids], here));
        if (foreign)
          notify(
            plural(foreign, {
              one: "A picture was left out. Save pictures from other places to this device and insert them as files.",
              other:
                "{n} pictures were left out. Save pictures from other places to this device and insert them as files.",
            }),
            { seconds: 12 },
          );
        return html;
      },
    },
  });

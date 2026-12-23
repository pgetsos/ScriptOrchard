import { marked } from "marked";
import type { Scene } from "../shared/model";
import { scriptHtml } from "../shared/script";

// On its own, because the reading page needs this and not the editor.

/**
 * A scene as HTML, which still has to be sanitised. Screenplays that earlier
 * releases imported are stored as plain lines. Markdown would run a name and
 * a speech together, so each line becomes a paragraph of its own.
 */
export const sceneHTML = ({ html, body }: Pick<Scene, "body" | "html">) =>
  html ? body : (scriptHtml(body) ?? marked.parse(body, { async: false }));

// The comments of the open project, for the workspace.
import type { CommentAction } from "../shared/comments";
import { may } from "./access";
import { createTalk, type Talk } from "./comments";
import { findScene } from "./sceneText";
import { api, writer, type Studio } from "./store";

/** Does what the server would do, for somebody who writes without one. */
function alone(s: Studio, action: CommentAction, key: string) {
  if (navigator.onLine || !may(s, "write")) return false;
  if (action.action === "seen") return true;
  if (action.action === "delete")
    throw Error("Comments can only be deleted while you are connected.");
  const at = new Date().toISOString(),
    author = s.user.role === "owner" ? writer() : s.user.name;
  s.update((p) => {
    if (action.action === "add") {
      const { body, quote = "", from = 0 } = action;
      (findScene(p, action.scene)!.comments ??= []).push({
        id: key,
        author,
        body,
        quote,
        from,
        at,
        resolved: false,
      });
      return;
    }
    const note = s.rows
      .flatMap((r) => findScene(p, r.scene.id)?.comments ?? [])
      .find((n) => n.id === action.id);
    if (!note) return;
    if (action.action === "resolve") note.resolved = action.resolved;
    else if (action.action === "reply")
      (note.replies ??= []).push({ id: key, author, at, body: action.body });
    else {
      const target = action.reply
        ? note.replies?.find((r) => r.id === action.reply)
        : note;
      if (target) target.body = action.body;
    }
  });
  return true;
}

const talks = new WeakMap<Studio["store"], Talk>();
/** The comments of the open project. */
export function talkOf(s: Studio): Talk {
  let talk = talks.get(s.store);
  if (!talk)
    talks.set(
      s.store,
      (talk = createTalk({
        request: (method, data) => api("comments", method, data),
        before: () => s.save(),
        accept: (reply) => s.acceptRemote(reply),
        alone: (action, key) => alone(s, action, key),
        name: () => (s.user.role === "owner" ? writer() : undefined),
      })),
    );
  return talk;
}

import { mapScenes, scenesById } from "./clean.ts";
import type { Project, Scene } from "./schema.ts";

export type Note = NonNullable<Scene["comments"]>[number];
export type Reply = NonNullable<Note["replies"]>[number];

/** What people may do with comments, as they send it to the server. */
export type CommentAction =
  | {
      action: "add";
      scene: string;
      body: string;
      quote?: string;
      from?: number;
    }
  | { action: "reply"; id: string; body: string }
  | { action: "edit"; id: string; reply?: string; body: string }
  | { action: "delete"; id: string; reply?: string }
  | { action: "resolve"; id: string; resolved: boolean }
  /** The newest comment that somebody saw in each thread, by its time. */
  | { action: "seen"; seen: Record<string, string> };
/** The longest comment and the longest passage it can be about. */
export const longestComment = 5000,
  longestQuote = 2000;
/** What a person's browser needs to show comments, besides the comments. */
export type About = {
  /** Comments and replies this person wrote. */
  mine: string[];
  /** How far this person has read each thread. */
  seen: Record<string, string>;
};
/** Follows the name of everybody who came with a reader link. */
export const guestMark = " (guest)";

/** The items of `before` in their order, with what `now` has of them or adds. */
function united<T extends { id: string }>(
  now: readonly T[] | undefined,
  before: readonly T[],
  both: (now: T, before: T) => T = (x) => x,
): readonly T[] {
  if (!now?.length) return before;
  const left = new Map(now.map((x) => [x.id, x]));
  const all = before.map((old) => {
    const x = left.get(old.id);
    if (!x) return old;
    left.delete(old.id);
    return both(x, old);
  });
  all.push(...left.values());
  return all.length === now.length && all.every((x, i) => x === now[i])
    ? now
    : all;
}

/**
 * A project with every comment and reply that `stored` has on the same scenes.
 * Saving a project can add comments and never takes one away, because the
 * project may come from a tab that did not know about them yet. Comments are
 * deleted one at a time, see server/comments.ts.
 */
export function keepComments(project: Project, stored: Project): Project {
  const before = scenesById(stored);
  return mapScenes(project, (scene) => {
    const old = before.get(scene.id)?.comments;
    if (!old?.length || old === scene.comments) return scene;
    const comments = united(scene.comments, old, (note, was) => {
      if (note === was || !was.replies?.length) return note;
      const replies = united(note.replies, was.replies) as Reply[];
      return replies === note.replies ? note : { ...note, replies };
    }) as Note[];
    return comments === scene.comments ? scene : { ...scene, comments };
  });
}

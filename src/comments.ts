// Comments in the browser: sending them, and what this person has read. The
// comments themselves are part of the project.
import {
  longestQuote,
  type About,
  type CommentAction,
  type Note,
} from "../shared/comments";
import { id, type Project } from "../shared/model";
import { channel } from "./ui";

/** What somebody is writing. It stays here while the panel is closed. */
export type Draft = { body: string; quote: string; from: number; key?: string };
type Known = About & { ids: ReadonlySet<string> };
type Reply = About & { rev: number; id?: string; project?: Project };

type Env = {
  request: (method: string, data?: unknown) => Promise<Reply>;
  /** Puts what was written so far on the server, and takes in an answer. */
  before?: () => Promise<unknown>;
  accept: (reply: { rev: number; project: Project }) => unknown;
  /** Does it without a server. False when that is not possible. */
  alone?: (action: CommentAction, key: string) => boolean;
  /** The name the owner writes under. */
  name?: () => string | undefined;
  /** Where unsent text is kept, when it should outlive the page. */
  drafts?: Map<string, Draft>;
};
const unreachable =
  "Couldn’t reach the server. Your comment is still here, so try again when you are connected.";

export function createTalk(env: Env) {
  const about = channel<Known | undefined>(undefined);
  const drafts = env.drafts ?? new Map<string, Draft>();
  const wanted = new Set<string>();
  let loading = false;
  return {
    about,
    drafts,
    /** Asks what is new when the project has comments this tab doesn't know. */
    async check(notes: readonly Note[]) {
      for (const note of notes)
        for (const { id } of [note, ...(note.replies ?? [])]) wanted.add(id);
      if (loading) return;
      loading = true;
      try {
        // More can arrive while the server answers.
        while ([...wanted].some((x) => !about.get()?.ids.has(x))) {
          const ids = new Set(wanted);
          const { mine, seen } = await env.request("GET");
          about.set({ mine, seen, ids });
        }
      } catch {
        // Without an answer nothing is marked as new.
      } finally {
        loading = false;
      }
    },
    /**
     * Sends an action and tells the id of a new comment. A second try with the
     * same key adds nothing twice.
     */
    async send(action: CommentAction, key = id()) {
      if (env.alone?.(action, key)) return;
      try {
        await env.before?.();
        const reply = await env.request("POST", {
          ...action,
          key,
          name: env.name?.(),
        });
        // Text typed meanwhile is saved before the answer is taken in.
        if (reply.project) {
          await env.before?.();
          await env.accept({ rev: reply.rev, project: reply.project });
        }
        const { mine, seen } = reply;
        about.set({
          mine,
          seen,
          ids: new Set([...(about.get()?.ids ?? []), ...mine]),
        });
        return reply.id;
      } catch (e) {
        throw e instanceof TypeError ? Error(unreachable) : e;
      }
    },
  };
}
export type Talk = ReturnType<typeof createTalk>;

/**
 * Somebody else wrote this, and this person has not seen it yet. A comment can
 * arrive before the answer that says whose it is, and is not new until then.
 */
export function isNew(note: Note, about: Known | undefined) {
  if (!about) return false;
  const seen = about.seen[note.id] ?? "";
  return [note, ...(note.replies ?? [])].some(
    (x) =>
      !!x.at &&
      x.at > seen &&
      about.ids.has(x.id) &&
      !about.mine.includes(x.id),
  );
}
export const latest = (note: Note) => note.replies?.at(-1)?.at ?? note.at ?? "";

/** The comment somebody chose, in the text or in a list. */
export type Pointed = { id: string; from: "text" | "list" };
export const pointed = channel<Pointed | null>(null);

/** A passage as it goes along with a comment. */
export const passage = (quote: string) => quote.slice(0, longestQuote);

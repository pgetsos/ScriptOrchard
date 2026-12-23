import type { Message } from "../shared/message.ts";
import { remember, t } from "./i18n.ts";
import { goOn, joinReply } from "./replies.ts";

// How the writing assistant works through its steps. Whatever a model wrote
// stays, even when it stopped half way, and can be continued from there.

export type Plan = {
  /** How many requests build on each other. */
  steps: number;
  /** The request for one step, given the text of the step before. */
  prompt: (step: number, previous: string) => string;
  /** What is sent along with every request. */
  material: Record<string, unknown>;
  /** The model that takes over when the first one fails, or "". */
  backup: string;
};
export type Place = { step: number; previous: string };
export type Draft = Place & {
  text: string;
  /** Who wrote it. */
  model: string;
  plan: Plan;
  /** Why it ended early, in English. */
  stopped?: string;
  /** The text is the finished step before, as this one brought nothing. */
  waiting?: boolean;
};
type Reply = { content: string; stopped?: string; truncated?: boolean };

/** Asks for the rest of a text that ended early. */
const rest = (prompt: string, begun: string) =>
  prompt + "\n\nYour last reply, which ended early:\n" + begun + "\n\n" + goOn;

/** An error in English, which t() can still translate. */
function reasonOf(error: unknown) {
  // not translated: SuggestionCard compares it
  if (!(error instanceof Error)) return "Stopped";
  const { text, values } = error as Error & Partial<Message>;
  return text && values
    ? remember({ text, values }, error.message)
    : error.message;
}

/** Where to go on with a draft that ended early. */
export const goOnFrom = (draft: Draft) =>
  draft.waiting
    ? { step: draft.step, previous: draft.text, begun: "" }
    : { step: draft.step, previous: draft.previous, begun: draft.text };

/**
 * Works through a plan and returns every draft that came of it: the last one
 * is the result, and before it what a model wrote that another replaced.
 * Throws when there is no text at all.
 */
export async function work({
  plan,
  from = { step: 0, previous: "" },
  model,
  aborted,
  send,
  progress,
  notify,
}: {
  plan: Plan;
  from?: Place & { begun?: string };
  model: string;
  aborted: () => boolean;
  /** Resolves with what arrived, and why it ended early. */
  send: (
    model: string,
    prompt: string,
    progress: (text: string) => void,
  ) => Promise<Reply>;
  progress: (text: string) => void;
  notify: (message: string) => void;
}): Promise<Draft[]> {
  const drafts: Draft[] = [],
    { backup } = plan;
  let { step, previous, begun = "" } = from,
    writer = model;
  for (; ; step++) {
    const place = { plan, step, previous },
      last = step === plan.steps - 1,
      prompt = plan.prompt(step, previous);
    const ask = () =>
      send(writer, begun ? rest(prompt, begun) : prompt, (text) =>
        progress(joinReply(begun, text)),
      );
    let reply: Reply;
    try {
      reply = await ask();
      if (reply.stopped && !reply.truncated && backup && !aborted()) {
        // The backup starts over, and what the first one wrote stays.
        const text = joinReply(begun, reply.content);
        drafts.push({ ...place, text, model: writer, stopped: reply.stopped });
        throw Error(reply.stopped);
      }
    } catch (error) {
      try {
        if (aborted() || !backup || writer === backup) throw error;
        writer = backup;
        begun = "";
        notify(t("Primary model failed. Using {model}", { model: writer }));
        progress("");
        reply = await ask();
      } catch (problem) {
        if (drafts.length) return drafts;
        if (!previous) throw problem;
        const stopped = reasonOf(problem);
        return [
          { ...place, text: previous, model: writer, stopped, waiting: true },
        ];
      }
    }
    const text = joinReply(begun, reply.content);
    // A shortened step in between is still worth building on.
    if (last || (reply.stopped && !reply.truncated))
      return [
        ...drafts,
        {
          ...place,
          text,
          model: writer,
          ...(reply.stopped && { stopped: reply.stopped }),
        },
      ];
    if (reply.truncated)
      notify(t("Step {n} reached the output limit.", { n: step + 1 }));
    previous = text;
    begun = "";
  }
}

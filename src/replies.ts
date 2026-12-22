import type { Message } from "../shared/model.ts";

// An answer from a model costs time or money, so one that ends early is kept,
// and asking again adds a version instead of replacing the last one.

export type Answer = { content: string; model?: string; stopped?: boolean };
/** The most answers kept for one question. */
export const versionLimit = 5;

/** The prompt that lets a model go on with a reply that ended early. */
export const goOn =
  "Continue your last reply from exactly where it ends. Do not repeat or summarize any of it, and add no introduction.";

/** Joins the rest of a reply to its beginning. */
export function joinReply(before: string, after: string) {
  const gap =
    /[\p{L}\p{N},;:.!?…)\]”’"]$/u.test(before) &&
    /^[\p{L}\p{N}([“‘"]/u.test(after) &&
    // These scripts have no spaces between words.
    !/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(
      after,
    );
  return before + (gap ? " " : "") + after;
}

const only = ({ content, model, stopped }: Answer): Answer => ({
  content,
  ...(model && { model }),
  ...(stopped && { stopped }),
});
/** Every answer to one question, and which of them is shown. */
export function versionsOf(message: Message) {
  const list: Answer[] = message.versions?.length
    ? message.versions
    : [only(message)];
  const at = list.findIndex(
    (x) => x.content === message.content && x.model === message.model,
  );
  return { list, at: at < 0 ? list.length - 1 : at };
}
function show(message: Message, answer: Answer) {
  delete message.stopped;
  delete message.model;
  Object.assign(message, only(answer));
}
/** Shows an earlier or later answer. The conversation goes on from it. */
export function showVersion(message: Message, at: number) {
  const { list } = versionsOf(message);
  if (list[at]) show(message, list[at]);
}
/** Adds another answer to the same question and shows it. */
export function addVersion(message: Message, answer: Answer) {
  message.versions = [...versionsOf(message).list, only(answer)].slice(
    -versionLimit,
  );
  show(message, answer);
}
/** Adds the rest of a reply that ended early. */
export function continueWith(message: Message, answer: Answer) {
  const { list, at } = versionsOf(message);
  const whole = {
    ...answer,
    content: joinReply(message.content, answer.content),
  };
  if (message.versions) message.versions = list.with(at, only(whole));
  show(message, whole);
}

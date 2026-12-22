import { useEffect, useState } from "react";
import type { Issue } from "./proofMarks";
import { api } from "./store";

const suggested = new Map<string, string[]>();
/** A word can have other corrections in another language. */
const wordIn = (x?: Issue) => (x && !x.fixes ? x.lang + ":" + x.word : "");
async function lookUp(key: string, signal?: AbortSignal) {
  if (suggested.has(key)) return;
  const at = key.indexOf(":");
  const body = { lang: key.slice(0, at), word: key.slice(at + 1) };
  suggested.set(key, await api("proof/word", "POST", body, signal));
}
/** Corrections for one finding, or undefined while they load. */
export function useFixes(issue?: Issue, next?: Issue) {
  const [, loaded] = useState(0);
  const word = wordIn(issue),
    ahead = wordIn(next);
  useEffect(() => {
    if (!word || suggested.has(word)) return;
    const ctl = new AbortController();
    lookUp(word, ctl.signal)
      .catch(() => {
        // Ignoring and accepting still work without suggestions.
        if (!ctl.signal.aborted) suggested.set(word, []);
      })
      .finally(() => {
        if (!ctl.signal.aborted) loaded((n) => n + 1);
      });
    return () => ctl.abort();
  }, [word]);
  const ready = !word || suggested.has(word);
  useEffect(() => {
    if (ready && ahead) void lookUp(ahead).catch(() => {});
  }, [ready, ahead]);
  return issue?.fixes ?? (word ? suggested.get(word) : undefined);
}
/** Give a correction the capitals of the word it replaces. */
export function matchCase(fix: string, from: string, word: string) {
  if (word.length > 1 && word === word.toUpperCase()) return fix.toUpperCase();
  if (/^\p{Lu}/u.test(word)) return fix[0].toUpperCase() + fix.slice(1);
  return /^\p{Lu}/u.test(from) ? fix[0].toLowerCase() + fix.slice(1) : fix;
}

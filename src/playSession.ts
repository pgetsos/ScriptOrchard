import { advance, start, type State } from "../shared/game.ts";
import type { Choice, Game } from "../shared/model.ts";
import { t } from "./i18n.ts";

type Frame = {
  prior: Omit<State, "log">;
  label: string;
  logSize: number;
  pathSize: number;
  choiceSize: number;
  manual: boolean;
};

export type PlaySession = {
  first: string;
  path: string[];
  choices: string[];
  state: State;
  frames: Frame[];
};

export function beginSession(g: Game, first: string): PlaySession {
  return {
    first,
    path: [first],
    choices: [],
    state: start(g, first),
    frames: [],
  };
}

// Each frame keeps the immutable state immediately before the action. Logs
// and IDs are append-only until a rewind, so just remember their lengths.
export function stepSession(
  session: PlaySession,
  next: State,
  label: string,
  choice?: string,
): PlaySession {
  const { log, ...prior } = session.state;
  const frame: Frame = {
    prior,
    label,
    logSize: log.length,
    pathSize: session.path.length,
    choiceSize: session.choices.length,
    manual: !choice,
  };
  const moved = next.at && (choice || session.state.at !== next.at);
  return {
    ...session,
    state: choice ? next : { ...next, log: [...log, label] },
    frames: [...session.frames, frame],
    path: moved ? [...session.path, next.at] : session.path,
    choices: choice ? [...session.choices, choice] : session.choices,
  };
}

export function followChoice(
  g: Game,
  session: PlaySession,
  c: Choice,
): PlaySession {
  const line = g.lines.find((l) => l.id === session.state.at);
  const live = line?.choices.find((x) => x.id === c.id);
  if (!live) throw Error("This reply changed. Choose another response.");
  const state = advance(g, session.state, live, t);
  if (!Object.values(state.values).every(Number.isFinite))
    throw Error("State exceeded numeric range.");
  return stepSession(session, state, live.text || t("Continue"), live.id);
}

export function rewind(
  session: PlaySession,
  index = session.frames.length - 1,
): PlaySession {
  const frame = session.frames[index];
  if (!frame) return session;
  return {
    ...session,
    frames: session.frames.slice(0, index),
    choices: session.choices.slice(0, frame.choiceSize),
    path: session.path.slice(0, frame.pathSize),
    state: { ...frame.prior, log: session.state.log.slice(0, frame.logSize) },
  };
}

/** The state of a quest, as people see it. */
export const questState = (q: string, s: Omit<State, "log">) =>
  s.done.includes(q)
    ? t("Complete")
    : s.failed?.includes(q)
      ? t("Failed")
      : t("Open", {}, "quest");

export function changesSince(g: Game, session: PlaySession) {
  const previous = session.frames.at(-1)?.prior;
  if (!previous) return [];
  const delta: string[] = [];
  for (const v of g.variables) {
    const from = previous.values[v.id] ?? v.initial,
      to = session.state.values[v.id] ?? v.initial;
    if (from !== to) delta.push(v.title + " · " + from + " → " + to);
  }
  for (const q of g.quests) {
    const from = questState(q.id, previous),
      to = questState(q.id, session.state);
    if (from !== to) delta.push(q.title + " · " + from + " → " + to);
  }
  return delta;
}

// Coverage expects interleaved identifiers. Overrides don't count as replies.
export function coveragePath(session: PlaySession) {
  const steps = [session.first];
  for (const [index, frame] of session.frames.entries()) {
    if (!frame.manual) steps.push(session.choices[frame.choiceSize]);
    const next = session.frames[index + 1]?.prior.at ?? session.state.at;
    if (next && (!frame.manual || next !== frame.prior.at)) steps.push(next);
  }
  return steps;
}

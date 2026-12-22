// Changes one part of a project without copying the rest. Whatever stays the
// same is the same object afterwards, so views and saving can skip it.

import { speakers } from "./conversations.ts";
import type { Project } from "./model.ts";
import { copy } from "./patch.ts";

type Part = Record<string, unknown>;
const isObject = (x: unknown): x is Part => typeof x === "object" && x !== null;

/**
 * Puts the old objects back wherever the draft still says the same. Like
 * `share` in patch.ts, but it runs at every keystroke and the draft is private,
 * so it works in place and creates nothing.
 */
function settle(old: unknown, next: unknown): unknown {
  if (old === next || !isObject(old) || !isObject(next)) return next;
  let equal = true;
  if (Array.isArray(next)) {
    if (!Array.isArray(old)) return next;
    let byId: Map<unknown, unknown> | undefined;
    if (old.length !== next.length) equal = false;
    for (let i = 0; i < next.length; i++) {
      const x: unknown = next[i];
      let from: unknown = old[i];
      if (x === from) continue;
      if (isObject(x)) {
        if (x.id && !(isObject(from) && from.id === x.id)) {
          // Items that moved are found by their id.
          byId ??= new Map(old.map((o) => [isObject(o) ? o.id : o, o]));
          from = byId.get(x.id);
        }
        const item = settle(from, x);
        if (item !== x) next[i] = item;
        if (item === old[i]) continue;
      }
      equal = false;
    }
    return equal ? old : next;
  }
  if (Array.isArray(old)) return next;
  let count = 0;
  for (const key in next) {
    count++;
    const x = next[key],
      from = old[key];
    if (x === from && (x !== undefined || key in old)) continue;
    if (isObject(x)) {
      const part = settle(from, x);
      if (part !== x) next[key] = part;
      if (part === from) continue;
    }
    equal = false;
  }
  if (equal) for (const _ in old) count--;
  return equal && !count ? old : next;
}
/** Holds nearly everything of a game, so its lists are opened one by one. */
const nested = "game";

/** An object whose parts are copied when they are first used. */
function open(base: Part) {
  const draft: Part = {},
    used = new Map<string, { value: unknown; close?: () => Part }>();
  for (const key of Object.keys(base)) {
    const value = base[key];
    if (!value || typeof value !== "object") {
      draft[key] = value;
      continue;
    }
    Object.defineProperty(draft, key, {
      enumerable: true,
      configurable: true,
      get() {
        let part = used.get(key);
        if (!part) {
          if (key === nested && !Array.isArray(value)) {
            const inner = open(value as Part);
            part = { value: inner.draft, close: inner.close };
          } else part = { value: copy(value) };
          used.set(key, part);
        }
        return part.value;
      },
      set(next: unknown) {
        Object.defineProperty(draft, key, {
          enumerable: true,
          configurable: true,
          writable: true,
          value: next,
        });
      },
    });
  }
  /** The result, or `base` itself when nothing changed. */
  function close(): Part {
    const next: Part = {};
    const keys = Object.keys(draft);
    let equal = keys.length === Object.keys(base).length;
    for (const key of keys) {
      const lazy = !!Object.getOwnPropertyDescriptor(draft, key)!.get;
      const part = used.get(key);
      next[key] = !lazy
        ? settle(base[key], draft[key])
        : !part
          ? base[key]
          : part.close
            ? part.close()
            : settle(base[key], part.value);
      if (!Object.hasOwn(base, key) || next[key] !== base[key]) equal = false;
    }
    return equal ? base : next;
  }
  return { draft, close };
}

/** Lines of a character carry the name of its Codex entry. */
function castNames(p: Project): Project {
  if (!p.game) return p;
  const speakerOf = speakers(p);
  let changed = false;
  const lines = p.game.lines.map((line) => {
    const speaker = speakerOf(line);
    if (speaker === line.speaker) return line;
    changed = true;
    return { ...line, speaker };
  });
  return changed ? { ...p, game: { ...p.game, lines } } : p;
}

/** The project after `recipe` changed a draft of it. `base` stays as it is. */
export function change(
  base: Project,
  recipe: (draft: Project) => unknown,
): Project {
  const { draft, close } = open(base as unknown as Part);
  recipe(draft as unknown as Project);
  const next = close() as unknown as Project;
  return next.entries === base.entries && next.game === base.game
    ? next
    : castNames(next);
}

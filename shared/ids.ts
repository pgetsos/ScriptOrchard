import { id } from "./model.ts";

// Ids are unique in a project, also those inside the text of a scene.

/** Fields that name something by its id. */
const references = new Set(
  "id cast location dependsOn parent other scene source target place setup payoff due character npc start path".split(
    " ",
  ),
);
const uuid = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/gi;
/** Every id, wherever it is. Categories are known by their name instead. */
export function idsOf(value: unknown, found = new Set<string>()) {
  // Notes are part of the text they belong to.
  if (typeof value === "string")
    for (const [, key] of value.matchAll(/data-footnote="([\w-]{8,64})"/g))
      found.add(key);
  if (!value || typeof value !== "object") return found;
  if (Array.isArray(value)) for (const item of value) idsOf(item, found);
  else
    for (const [key, part] of Object.entries(value))
      if (key === "id" && typeof part === "string") found.add(part);
      else if (key !== "categories") idsOf(part, found);
  return found;
}
/** A copy in which ids that are taken already are new, wherever they stand. */
export function withFreshIds<T>(from: T, taken: ReadonlySet<string>): T {
  const fresh = new Map<string, string>();
  for (const key of idsOf(from)) if (taken.has(key)) fresh.set(key, id());
  if (!fresh.size) return structuredClone(from);
  const copy = (value: unknown, key = ""): unknown => {
    if (typeof value === "string") {
      // Text of a scene names Codex entries and notes by their id.
      const next = value.replace(uuid, (x) => fresh.get(x) ?? x);
      return next === value && references.has(key)
        ? (fresh.get(value) ?? value)
        : next;
    }
    if (Array.isArray(value)) return value.map((x) => copy(x, key));
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, part]) => [key, copy(part, key)]),
    );
  };
  return copy(from) as T;
}

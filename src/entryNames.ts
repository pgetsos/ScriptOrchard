import type { Entry } from "../shared/model.ts";

/**
 * Another entry that already answers to a name. A name shared by two entries
 * links to both of them wherever it is mentioned.
 */
export function sameName(
  entries: readonly Entry[],
  title: string,
  except = "",
): { entry: Entry; alias: boolean } | undefined {
  const name = title.trim().toLowerCase();
  if (!name) return;
  const is = (x: string) => x.trim().toLowerCase() === name;
  const others = entries.filter((e) => e.id !== except);
  const entry = others.find((e) => is(e.title));
  if (entry) return { entry, alias: false };
  const known = others.find((e) => e.aliases.some(is));
  return known && { entry: known, alias: true };
}

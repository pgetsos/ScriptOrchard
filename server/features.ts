// What stays off until the owner of the workspace turns it on.
import type { DatabaseSync } from "node:sqlite";
import { settings } from "./settings.ts";

export const optional = ["passkeys", "tokens", "updates"] as const;
export type Feature = (typeof optional)[number];

export function features(db: DatabaseSync) {
  const { read, write } = settings(db);
  const all = (): Record<Feature, boolean> => {
    const saved = read<Partial<Record<Feature, boolean>>>("features");
    return {
      passkeys: saved?.passkeys === true,
      tokens: saved?.tokens === true,
      updates: saved?.updates === true,
    };
  };
  return {
    all,
    on: (feature: Feature) => all()[feature],
    set(feature: Feature, value: boolean) {
      write("features", { ...all(), [feature]: value });
      return all();
    },
  };
}

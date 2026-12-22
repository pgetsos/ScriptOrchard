import { useSyncExternalStore } from "react";
import { channel } from "./ui";

const kept = new Map<string, ReturnType<typeof channel<any>>>();

/**
 * State that outlives its component, for as long as the tab is open. Pages are
 * taken away when another opens, and what someone was typing there is not.
 */
export function useKept<T>(key: string, initial: T) {
  let value = kept.get(key) as ReturnType<typeof channel<T>> | undefined;
  if (!value) kept.set(key, (value = channel(initial)));
  const now = useSyncExternalStore(value.subscribe, value.get);
  return [now, value.set, value.get] as const;
}

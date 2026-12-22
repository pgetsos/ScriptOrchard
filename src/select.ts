import { useRef, useSyncExternalStore } from "react";

export type Source<T> = {
  get: () => T;
  subscribe: (listener: () => void) => () => void;
};
/** Whether two lists or objects hold the same values, one level deep. */
export function shallow<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const keys = Object.keys(a);
  return (
    Array.isArray(a) === Array.isArray(b) &&
    keys.length === Object.keys(b).length &&
    keys.every(
      (k) =>
        Object.hasOwn(b, k) &&
        Object.is((a as Record<string, unknown>)[k], (b as any)[k]),
    )
  );
}
/**
 * One part of a value that lives outside React state. The component renders
 * again only when that part changes.
 */
export function useSelected<T, S>(
  source: Source<T>,
  select: (value: T) => S,
  equal: (a: S, b: S) => boolean = Object.is,
): S {
  const last = useRef<{ from: T; select: (value: T) => S; value: S }>(
    undefined,
  );
  return useSyncExternalStore(source.subscribe, () => {
    const from = source.get(),
      known = last.current;
    if (known && known.from === from && known.select === select)
      return known.value;
    const next = select(from);
    const value = known && equal(known.value, next) ? known.value : next;
    last.current = { from, select, value };
    return value;
  });
}

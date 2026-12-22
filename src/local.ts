// Conveniences this browser remembers, such as open tabs and panel sizes.
// Storage can be full, blocked or hold something from another version. None of
// that may stop the workspace from opening.

export function keep(key: string, value: unknown) {
  try {
    localStorage.setItem(
      key,
      typeof value === "string" ? value : JSON.stringify(value),
    );
  } catch {}
}
export function recallText(key: string) {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}
/** A stored JSON value, or the fallback when it is missing or damaged. */
export function recall<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(recallText(key) || "null") as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}
/** A stored list of names or IDs, without anything else that got in. */
export function recallList(key: string) {
  const list = recall<unknown>(key, []);
  return Array.isArray(list)
    ? [...new Set(list.filter((x) => typeof x === "string"))]
    : [];
}

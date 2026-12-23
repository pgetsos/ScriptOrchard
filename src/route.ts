// Hash routes for the workspace. This module has no imports and does not touch
// the DOM when it loads, so node:test can check it directly.
//
//   #/<book>/manuscript/<sceneId>      #/<book>/codex/<entryId>
//   #/<book>/game/<view>/<lineId>      #/<book>/board[/<view>]
//   #/<book>/world/<tab>               #/<book>/review
//   #/projects                         #/settings/<section>

export type Route = {
  /** Project id. Projects and Settings belong to the open project, so they omit it. */
  book?: string;
  /** Workspace destination, e.g. "Manuscript" or "Settings". */
  page: string;
  /** Tab within the destination. Parsed routes carry its URL slug. */
  sub?: string;
  /** Selected scene, Codex entry or dialogue line. */
  item?: string;
};

// i18n
export const settingsSections = [
  "Account",
  "Appearance",
  "Project",
  "AI",
  "Team",
  "Workspace",
  "Server",
];

// i18n
const pages: Record<string, string> = {
  manuscript: "Manuscript",
  codex: "Codex",
  snippets: "Snippets",
  chats: "Chats",
  board: "Board",
  world: "World",
  game: "Game",
  workshop: "Workshop",
  review: "Review",
  projects: "Projects",
  settings: "Settings",
};
const shared = new Set(["Projects", "Settings"]);
const tabbed = new Set(["Board", "World", "Game", "Settings"]);
const selectable = new Set(["Manuscript", "Codex", "Game"]);

/** "Scene overview" → "scene-overview". */
export const slug = (label: string) =>
  label
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");

/** Find the label a slug stands for, e.g. "story-map" → "Story map". */
export function label(value: string | undefined, labels: readonly string[]) {
  if (!value) return undefined;
  const key = slug(value);
  return labels.find((l) => slug(l) === key);
}

export function parse(hash: string): Route | null {
  const path = hash.replace(/^#/, "");
  if (!path.startsWith("/")) return null;
  let parts: string[];
  try {
    parts = path
      .slice(1)
      .split("/")
      .filter(Boolean)
      .map((p) => decodeURIComponent(p));
  } catch {
    return null;
  }
  const [first, ...rest] = parts;
  if (!first) return null;
  const top = pages[first.toLowerCase()];
  if (top && shared.has(top))
    return top === "Settings" && rest[0]
      ? { page: top, sub: rest[0] }
      : { page: top };
  const [section = "manuscript", a, b] = rest;
  const page = pages[section.toLowerCase()];
  if (!page) return null;
  const route: Route = { book: first, page };
  if (page === "Game") {
    if (a) route.sub = a;
    if (a && b) route.item = b;
  } else if (tabbed.has(page)) {
    if (a) route.sub = a;
  } else if (selectable.has(page) && a) route.item = a;
  return route;
}

export function format(route: Route): string {
  const path = (...parts: (string | undefined)[]) =>
    "#/" +
    parts
      .filter((p): p is string => !!p)
      .map(encodeURIComponent)
      .join("/");
  const sub = route.sub ? slug(route.sub) : undefined;
  if (route.page === "Projects") return path("projects");
  if (route.page === "Settings") return path("settings", sub);
  const section = slug(route.page);
  if (route.page === "Game")
    return path(route.book, section, sub, sub ? route.item : undefined);
  // The default Board view keeps the short address.
  if (route.page === "Board")
    return path(route.book, section, sub === "chapters" ? undefined : sub);
  if (tabbed.has(route.page)) return path(route.book, section, sub);
  if (selectable.has(route.page)) return path(route.book, section, route.item);
  return path(route.book, section);
}

/**
 * A destination change gets its own history entry. Picking another scene or
 * dialogue line replaces it, so Back leaves the destination instead.
 */
export function isNewDestination(from: Route | null, to: Route) {
  if (!from) return false;
  if (from.book !== to.book || from.page !== to.page) return true;
  if (slug(from.sub || "") !== slug(to.sub || "")) return true;
  // Opening a Codex entry from the list is a destination. A new draft that
  // becomes an entry replaces its own history entry.
  return (
    to.page === "Codex" &&
    (from.item || "") !== (to.item || "") &&
    from.item !== "new"
  );
}

/** The project to open: the address first, then ?book=, then "main". */
export function resolveBook(hash: string, search: string) {
  return parse(hash)?.book || new URLSearchParams(search).get("book") || "main";
}

let started: string | undefined;
/** The project this page opened with. Changing project reloads the page. */
export function startBook() {
  return (started ??= resolveBook(location.hash, location.search));
}

/** Load another project. A changed query string guarantees a fresh page. */
export function projectAddress(book: string, page = "manuscript") {
  return (
    "/?book=" +
    encodeURIComponent(book) +
    "#/" +
    encodeURIComponent(book) +
    "/" +
    page
  );
}

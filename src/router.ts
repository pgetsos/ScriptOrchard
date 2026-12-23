import { useEffect, useLayoutEffect, useRef } from "react";
import { boardViews, gameTabs, instead, worldTabs } from "./pages";
import {
  format,
  isNewDestination,
  label,
  parse,
  settingsSections,
  type Route,
} from "./route";
import { book, type Studio } from "./store";
import { leaveDraft } from "./ui";

const tabs: Record<string, { list: readonly string[]; fallback: string }> = {
  Game: { list: gameTabs, fallback: "Dialogue" },
  World: { list: worldTabs, fallback: "Timeline" },
  Board: { list: boardViews, fallback: "Chapters" },
  Settings: { list: settingsSections, fallback: "Account" },
};

/** The address as a route in this project, with tab labels resolved. */
export function readRoute(hash = location.hash): Route | undefined {
  const r = parse(hash);
  if (!r || (r.book && r.book !== book)) return undefined;
  const t = tabs[r.page];
  return {
    ...r,
    book: r.page === "Projects" || r.page === "Settings" ? undefined : book,
    sub: t ? (label(r.sub, t.list) ?? t.fallback) : undefined,
  };
}

/** What the workspace shows, as a route. */
export function routeOf(s: Studio): Route {
  const page = s.page;
  if (page === "Projects") return { page };
  if (page === "Settings") return { page, sub: s.view("Settings", "Account") };
  const r: Route = { book, page };
  if (page === "Manuscript") r.item = s.row.scene.id;
  if (page === "Codex") r.item = s.entry || undefined;
  if (page === "Game") {
    r.sub = s.view("Game", "Dialogue");
    r.item = s.view("Game:line", "") || undefined;
  }
  if (page === "World") r.sub = s.view("World", "Timeline");
  if (page === "Board") r.sub = s.board.view;
  return r;
}

// The search part of the address. ?book= names the open project, so the
// project-independent Projects and Settings addresses reopen it on reload.
function query() {
  const params = new URLSearchParams(location.search);
  if (params.has("book") || book !== "main") params.set("book", book);
  const rest = params.toString();
  return rest ? "?" + rest : "";
}

// Dialogs that Back closes on phones, newest last. History entries made by
// an earlier page load keep their state, so entries carry this load's key.
type Overlay = { id: number; close: (stay: () => void) => void };
const overlays: Overlay[] = [];
const session = Math.random().toString(36).slice(2);
let counter = 0,
  ignored = 0;
function marker(): number | undefined {
  const state = history.state;
  return state?.session === session && typeof state.overlay === "number"
    ? state.overlay
    : undefined;
}
const entry = (id: number) => ({ overlay: id, session });
const owned = (id = marker()) =>
  id !== undefined && overlays.some((o) => o.id === id);

/**
 * On phones an open dialog gets its own history entry, so the Back gesture
 * closes it. close may keep the dialog open, for example to protect a draft,
 * by calling stay.
 */
export function useBackClose(
  active: boolean,
  close: (stay: () => void) => void,
) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!active || !matchMedia("(max-width: 940px)").matches) return;
    const overlay: Overlay = {
      id: ++counter,
      close: (stay) => latest.current(stay),
    };
    // Reuse the entry of a dialog that closed in the same update.
    const reuse = marker() !== undefined && !owned();
    overlays.push(overlay);
    history[reuse ? "replaceState" : "pushState"](
      entry(overlay.id),
      "",
      location.href,
    );
    return () => {
      overlays.splice(overlays.indexOf(overlay), 1);
      // Navigation in the same update takes over the entry. Otherwise remove
      // it so Back does not stop at a closed dialog.
      setTimeout(() => {
        if (marker() !== overlay.id) return;
        ignored++;
        history.back();
      });
    };
  }, [active]);
}

/**
 * Keep the address in step with the workspace. Destinations get their own
 * history entry and selections replace it. Back and Forward respect unsaved
 * drafts: Keep editing restores the address.
 */
export function useRouter(s: Studio) {
  const latest = useRef(s);
  latest.current = s;
  const url = format(routeOf(s));
  // An address, or a page remembered from before, that this person can't use.
  useLayoutEffect(() => {
    const to = instead(latest.current, routeOf(latest.current));
    if (to) latest.current.follow(to);
  });
  useBackClose(!!s.modal, (stay) =>
    leaveDraft(latest.current.modalDirty, () => latest.current.show(""), stay),
  );
  // The address that chose the first page. Another one can come before this
  // listens, which counts like any later change.
  const first = useRef({ hash: location.hash, listens: false });
  useEffect(() => {
    if (!first.current.listens && location.hash !== first.current.hash) return;
    if (location.hash === url && location.search === query()) return;
    const target = location.pathname + query() + url;
    const id = marker();
    const from = readRoute();
    if (
      (!latest.current.gameTools && from?.page === "Game") ||
      (from && instead(latest.current, from))
    )
      history.replaceState(null, "", target);
    else if (id !== undefined && !owned(id))
      history.replaceState(null, "", target);
    else if (
      id !== undefined ||
      !isNewDestination(from || null, routeOf(latest.current))
    )
      history.replaceState(history.state, "", target);
    else history.pushState(null, "", target);
  }, [url]);
  useEffect(() => {
    function guard(leave: () => void, stay: () => void) {
      const { entryDirty, modalDirty } = latest.current;
      const dirty = {
        get current() {
          return entryDirty.current || modalDirty.current;
        },
        set current(value: boolean) {
          entryDirty.current = modalDirty.current = value;
        },
      };
      leaveDraft(dirty, leave, stay);
    }
    function pop() {
      const s = latest.current;
      const shown = location.pathname + query() + format(routeOf(s));
      const resync = () => history.replaceState(history.state, "", shown);
      if (ignored) {
        ignored--;
        resync();
        return;
      }
      const top = overlays.at(-1);
      if (top && marker() !== top.id) {
        // Back closes the dialog on top and leaves the workspace as it was.
        resync();
        top.close(() => history.pushState(entry(top.id), "", shown));
        return;
      }
      const parsed = parse(location.hash);
      if (!parsed) return resync();
      const restore = () => history.pushState(null, "", shown);
      if (parsed.book && parsed.book !== book)
        return guard(() => location.reload(), restore);
      const address = readRoute();
      const target = (address && instead(s, address)) || address;
      if (target?.page === "Game" && !s.gameTools) return resync();
      if (!target) return;
      if (format(target) === format(routeOf(s)))
        return target === address ? undefined : resync();
      guard(() => s.follow(target), restore);
    }
    window.addEventListener("popstate", pop);
    if (!first.current.listens) {
      first.current.listens = true;
      if (location.hash !== first.current.hash) pop();
    }
    return () => window.removeEventListener("popstate", pop);
  }, []);
}

import type { CutSource } from "./Cutscenes";
import { updateCast } from "../server/conversations";
import type { Editor } from "@tiptap/core";
import { cacheDraft, isUnlocked } from "./offline";
import { useEffect, useRef, useState, useMemo } from "react";
import { id, outline, type Project } from "../server/model.ts";
import { reconcile } from "../server/merge.ts";
import { diff } from "../server/patch.ts";
import { inlineMedia } from "./media";
import { leaveDraft, notify } from "./ui";
import { startBook, type Route } from "./route";
export const book = startBook();
export const writer = () => localStorage.getItem("writer") || "Writer";
export async function api<T = any>(
  path: string,
  method = "GET",
  data?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const binary = data instanceof File;
  const r = await fetch("/api/" + path, {
    method,
    signal,
    headers: {
      "X-Writer": "1",
      "X-Project": book,
      ...(binary && /\.docx$/i.test(data.name) ? { "X-Word": "1" } : {}),
      "Content-Type": binary ? "application/octet-stream" : "application/json",
    },
    body: binary ? data : JSON.stringify(data),
  });
  if (r.status === 401) throw Error("Sign in to continue");
  if (r.status === 429)
    throw Error("Too many attempts. Try again in a minute.");
  const result = await r.json().catch(() => {
    if (r.ok) throw Error("The server response was incomplete. Please retry.");
    return { error: "Request failed" };
  });
  if (!r.ok)
    throw Object.assign(Error(result.error || "Request failed"), {
      status: r.status,
    });
  return result;
}
export async function download(project: Project) {
  // Backups embed recordings and portraits so they restore anywhere. If the
  // server is unreachable the references are kept.
  project = await inlineMedia(project);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(project, null, 2)], { type: "application/json" }),
  );
  link.download =
    "ScriptOrchard-" + new Date().toISOString().slice(0, 10) + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
export type Cursor = {
  name: string;
  id: string;
  scene: string;
  from: number;
  to: number;
};
export type Snapshot = {
  rev: number;
  project: Project;
  base?: Project;
  user?: { name: string; role: string };
};
// The server validates projects and can return object keys in schema order.
// Compare the JSON payload, preserving array order and ignoring key order.
function projectJSON(project: Project) {
  return JSON.stringify(project, (_, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((k) => [k, value[k]]),
        )
      : value,
  );
}
export function useDocument(initial: Snapshot) {
  const [p, setP] = useState(initial.project);
  const [status, setStatus] = useState(
    initial.base ? "Saved offline" : "Saved",
  );
  const [error, setError] = useState("");
  const [peers, setPeers] = useState<string[]>([]),
    [conflict, setConflict] = useState<Snapshot>();
  const user = initial.user || { name: "owner", role: "owner" },
    [cursors, setCursors] = useState<Cursor[]>([]),
    cursor = useRef({ scene: "", from: 0, to: 0 });
  const current = useRef(p),
    saved = useRef(initial.base || p),
    rev = useRef(initial.rev);
  const running = useRef<Promise<number> | null>(null);
  const timer = useRef<number>(0);
  // Editors commit their text after a short pause instead of on every
  // keystroke, so typing doesn't re-render the whole studio. Anything that
  // reads or replaces the project first flushes these pending commits.
  const pending = useRef(new Map<string, () => void>());
  function flushEdits() {
    if (!pending.current.size) return;
    const commits = [...pending.current.values()];
    pending.current.clear();
    for (const commit of commits) commit();
  }
  function defer(key: string, commit: () => void) {
    pending.current.set(key, commit);
    setStatus("Editing…");
  }
  const localTimer = useRef(0);
  function cache() {
    return cacheDraft({
      project: current.current,
      rev: rev.current,
      user,
      base: current.current === saved.current ? undefined : saved.current,
    });
  }
  function resume(data: Snapshot) {
    if (data.base) {
      current.current = data.project;
      saved.current = data.base;
      rev.current = data.rev;
      setP(data.project);
      void save().catch(() => {});
    } else void cache();
  }
  // Encrypting the offline copy is costly on large projects: write only the
  // latest state once edits pause.
  function local(now = false) {
    if (!isUnlocked()) return;
    clearTimeout(localTimer.current);
    const write = () => {
      localTimer.current = 0;
      void cache().catch(() =>
        setError("Could not save your local copy. Check device storage."),
      );
    };
    if (now) write();
    else localTimer.current = window.setTimeout(write, 1500);
  }
  /** Writes a pending offline copy straight away, as the page goes away. */
  function flushLocal() {
    if (localTimer.current) local(true);
  }
  function acceptRemote(snapshot: Snapshot, discard = false) {
    if (snapshot.rev <= rev.current) return;
    flushEdits();
    try {
      const project =
        discard || saved.current === current.current
          ? snapshot.project
          : reconcile(saved.current, current.current, snapshot.project);
      rev.current = snapshot.rev;
      saved.current = snapshot.project;
      current.current = project;
      setP(project);
      local();
      setError("");
      setConflict(undefined);
      setStatus(project === saved.current ? "Saved" : "Editing…");
    } catch (e: any) {
      setConflict(snapshot);
      setStatus("Unsaved");
      setError(e.message);
      throw e;
    }
  }
  async function save(label = "Autosave"): Promise<number> {
    flushEdits();
    clearTimeout(timer.current);
    if (running.current) await running.current;
    if (running.current) return save(label);
    if (saved.current === current.current && label === "Autosave")
      return rev.current;
    const project = current.current;
    setStatus("Saving…");
    // Send only the changes since the last saved revision. Imports and
    // restores replace the project, so they send it whole.
    const ops =
      label === "Import" || label === "Restore"
        ? null
        : diff(saved.current, project);
    const data = {
      rev: rev.current,
      ...(ops ? { patch: ops } : { project }),
      label,
      account: user.name,
    };
    const write = () =>
      api<{ rev: number; project?: Project }>("project", "PUT", data).catch(
        (e) => {
          // A patch the server can't apply falls back to the whole project.
          if (e.status !== 400 || !ops) throw e;
          return api<{ rev: number; project?: Project }>("project", "PUT", {
            rev: data.rev,
            project,
            label,
            account: user.name,
          });
        },
      );
    const job = write()
      .catch(async (error) => {
        // A dropped connection can lose either the request or the reply.
        // Check for a committed write before retrying the original revision.
        // A different pending edit still goes through the normal save queue.
        if (
          label !== "Autosave" ||
          !(error instanceof TypeError) ||
          !navigator.onLine
        )
          throw error;
        await new Promise((resolve) => setTimeout(resolve, 250));
        const latest = await api<Snapshot>("project");
        if (
          latest.rev === data.rev + 1 &&
          projectJSON(latest.project) === projectJSON(project)
        )
          return latest;
        return write();
      })
      .then((result) => {
        rev.current = result.rev;
        saved.current = result.project || project;
        if (result.project && current.current === project) {
          current.current = result.project;
          setP(result.project);
        }
        setConflict(undefined);
        setStatus(current.current === saved.current ? "Saved" : "Editing…");
        setError("");
        local();
        return result.rev;
      })
      .catch(async (e) => {
        if (e.status === 409 && label === "Autosave") {
          const latest = await api<Snapshot>("project");
          acceptRemote(latest);
          return latest.rev;
        }
        if (
          isUnlocked() &&
          (e instanceof TypeError || e.status === 502 || e.status === 503)
        ) {
          try {
            await cache();
          } catch (storageError) {
            setStatus("Unsaved");
            setError("Local storage failed. Download a copy before closing.");
            throw storageError;
          }
          setStatus("Saved offline");
          setError("Waiting to sync");
          throw e;
        }
        setError(e.message);
        setStatus("Unsaved");
        throw e;
      })
      .finally(() => {
        running.current = null;
      });
    running.current = job;
    await job;
    return current.current !== saved.current ? save() : rev.current;
  }
  function update(change: (copy: Project) => void, sceneKey?: string) {
    if (user.role === "viewer") {
      setError("Your account is read-only.");
      return;
    }
    flushEdits();
    const original = current.current;
    const copy = sceneKey
      ? {
          ...original,
          acts: original.acts.map((a) => ({
            ...a,
            chapters: a.chapters.map((c) => ({
              ...c,
              scenes: c.scenes.map((x) => (x.id === sceneKey ? { ...x } : x)),
            })),
          })),
        }
      : structuredClone(original);
    change(copy);
    if (!sceneKey) updateCast(copy);
    current.current = copy;
    setP(copy);
    local();
    setStatus("Editing…");
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save().catch(() => {}), 750);
  }
  /**
   * Apply a removal and offer Undo. Undo restores the exact earlier project
   * when nothing else changed, otherwise it re-applies only the removed parts.
   */
  function undoable(message: string, change: (copy: Project) => void) {
    if (user.role === "viewer") return update(change);
    flushEdits();
    const before = current.current;
    update(change);
    const after = current.current;
    if (after === before) return;
    notify(message, {
      undo: () => {
        const now = current.current;
        let next: Project;
        try {
          next = now === after ? before : reconcile(after, before, now);
        } catch {
          notify("Couldn’t undo because the same item changed since.", {
            tone: "error",
          });
          return;
        }
        update((copy) => {
          for (const key of Object.keys(copy)) delete (copy as any)[key];
          Object.assign(copy, structuredClone(next));
        });
      },
    });
  }
  useEffect(() => {
    let disposed = false,
      busy = false;
    // A refresh should replace this tab's heartbeat, not count it as a new writer.
    // New tabs can inherit sessionStorage from their opener, so reuse only on reload.
    const keyName = "presence:" + book;
    const navigation = performance.getEntriesByType("navigation")[0] as
      PerformanceNavigationTiming | undefined;
    const client =
      (navigation?.type === "reload" && sessionStorage.getItem(keyName)) ||
      id();
    sessionStorage.setItem(keyName, client);
    let retry = 0;
    const sync = async () => {
      if (busy || running.current) return;
      busy = true;
      try {
        const data = await api<
          Snapshot & { names: string[]; cursors: Cursor[] }
        >(
          "live?" +
            new URLSearchParams({
              client,
              name: writer(),
              scene: cursor.current.scene,
              from: String(cursor.current.from),
              to: String(cursor.current.to),
              rev: String(rev.current),
            }),
        );
        if (disposed || running.current) return;
        // A cancelled or partial poll must never erase the last valid presence.
        if (
          !Array.isArray(data?.names) ||
          !Array.isArray(data.cursors) ||
          !Number.isInteger(data.rev)
        )
          return;
        setPeers((old) =>
          JSON.stringify(old) === JSON.stringify(data.names) ? old : data.names,
        );
        setCursors((old) =>
          JSON.stringify(old) === JSON.stringify(data.cursors)
            ? old
            : data.cursors || [],
        );
        if (data.project) acceptRemote(data);
        if (
          isUnlocked() &&
          saved.current !== current.current &&
          Date.now() > retry
        ) {
          retry = Date.now() + 5000;
          void save().catch(() => {});
        }
      } catch {
      } finally {
        busy = false;
      }
    };
    const events = new EventSource(
      "/api/changes?book=" + encodeURIComponent(book),
    );
    events.onmessage = () => void sync();
    const watch = setInterval(sync, 1000);
    window.addEventListener("online", sync);
    const flush = () => {
      flushEdits();
      flushLocal();
      void save().catch(() => {});
    };
    function before(e: BeforeUnloadEvent) {
      flushEdits();
      flushLocal();
      if (current.current !== saved.current) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    function key(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        flush();
      }
    }
    window.addEventListener("beforeunload", before);
    window.addEventListener("keydown", key);
    document.addEventListener("visibilitychange", flush);
    return () => {
      disposed = true;
      clearInterval(watch);
      events.close();
      window.removeEventListener("online", sync);
      clearTimeout(timer.current);
      window.removeEventListener("beforeunload", before);
      window.removeEventListener("keydown", key);
      document.removeEventListener("visibilitychange", flush);
    };
  }, []);
  return {
    p,
    status,
    error,
    save,
    update,
    undoable,
    defer,
    flushEdits,
    peers,
    cursors,
    cursor,
    user,
    resume,
    cache,
    conflict,
    resolve: async (keep: boolean) => {
      if (!conflict) return;
      if (keep) {
        const local = current.current;
        acceptRemote(conflict, true);
        current.current = local;
        setP(local);
        await save("Snapshot");
      } else acceptRemote(conflict, true);
    },
  };
}
export const today = () => new Date().toISOString().slice(0, 10);
import type { Task } from "./Composer";
// Tabs a route selects. Tab labels are resolved by the router.
function routeViews(r?: Route): Record<string, string> {
  if (r?.page === "Game")
    return {
      Game: r.sub || "Dialogue",
      ...(r.item ? { "Game:line": r.item } : {}),
    };
  if (r?.page === "World") return { World: r.sub || "Timeline" };
  if (r?.page === "Settings") return { Settings: r.sub || "Account" };
  return {};
}
export function useStudio(initial: Snapshot, start?: Route) {
  const [task, compose] = useState<Task | null>(null);
  const [split, splitWith] = useState(
    () => sessionStorage.getItem("split:" + book) || "",
  );
  useEffect(() => sessionStorage.setItem("split:" + book, split), [split]);
  const latest = useRef<Project>(initial.project);
  const doc = useDocument(initial);
  const { p, update } = doc;
  latest.current = p;
  const rows = useMemo(() => outline(p), [p]);
  const [selected, select] = useState(
    () =>
      (start?.page === "Manuscript" &&
        rows.some((r) => r.scene.id === start.item) &&
        start.item) ||
      localStorage.getItem("scene" + book) ||
      rows.find((r) => r.scene.body.length > 400)?.scene.id ||
      rows[0].scene.id,
  );
  const index = Math.max(
    0,
    rows.findIndex((r) => r.scene.id === selected),
  );
  const row = rows[index];
  const [board, setBoard] = useState({
    view: (start?.page === "Board" && start.sub) || "Chapters",
    search: "",
    status: "",
  });
  const [page, setPage] = useState(start?.page || "Manuscript");
  const [source, setSource] = useState<CutSource>(() => ({
    mode: p.game?.lines.length ? "Conversation" : "Manuscript",
    first: p.game?.lines[0]?.id || "",
    scene: row.scene.id,
  }));
  const [modal, show] = useState("");
  const entryDirty = useRef(false);
  const modalDirty = useRef(false);
  useEffect(() => {
    function protectDraft(event: BeforeUnloadEvent) {
      if (!entryDirty.current && !modalDirty.current) return;
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", protectDraft);
    return () => window.removeEventListener("beforeunload", protectDraft);
  }, []);
  const [target, setTarget] = useState("");
  const [side, toggleSide] = useState(innerWidth > 940);
  // Visibility is temporary (drawer, focus mode, assistant). Density is a
  // desktop preference shared by all sections and projects in this browser.
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => localStorage.getItem("sidebar-collapsed") === "true",
  );
  const [outlineVisible, setOutlineVisible] = useState(
    () => localStorage.getItem("outline-hidden") !== "true",
  );
  function showOutline(value: boolean) {
    setOutlineVisible(value);
    localStorage.setItem("outline-hidden", String(!value));
  }
  function collapseSidebar(value: boolean) {
    setSidebarCollapsed(value);
    localStorage.setItem("sidebar-collapsed", String(value));
  }
  const [replyTarget, setReplyTarget] = useState<{
    editor: Editor;
    scene: string;
    replace: boolean;
  } | null>(null);
  const [ai, toggleAI] = useState(false);
  const [focus, setFocus] = useState(false);
  useEffect(() => setFocus(false), [page]);
  const [chat, setChat] = useState("");
  const [note, setNote] = useState("");
  const [epoch, remount] = useState(0);
  const [size, resize] = useState(Number(localStorage.getItem("size")) || 20);
  const [links, setLinks] = useState(localStorage.getItem("links") === "true");
  function go(key: string) {
    leaveDraft(entryDirty, () => {
      select(key);
      localStorage.setItem("scene" + book, key);
      setPage("Manuscript");
      if (innerWidth <= 940) toggleSide(false);
    });
  }
  // Sub-sections (World, Game, Board tabs) live here so search can open them.
  const [views, setViews] = useState<Record<string, string>>(() =>
    routeViews(start),
  );
  const view = (section: string, fallback: string) =>
    views[section] || fallback;
  const setView = (section: string, value: string) =>
    setViews((v) => (v[section] === value ? v : { ...v, [section]: value }));
  // The Codex entry shown in the Codex page editor ("new" for a draft).
  const [entry, selectEntry] = useState(
    start?.page === "Codex" ? start.item || "" : "",
  );
  function setEntry(key: string) {
    if (key !== entry) leaveDraft(entryDirty, () => selectEntry(key));
  }
  // The dialogue line selected in Game, plus an optional speaker filter.
  const [game, setGame] = useState<{
    line?: string;
    speaker?: string;
    quest?: string;
  }>({});
  function open(name: string, key = "") {
    // Commit text typed in the last moment, so the dialog or page sees it.
    doc.flushEdits();
    // Projects and Settings are destinations rather than dialogs.
    if (name === "Settings" || name === "Projects") {
      show("");
      jump(name, key || undefined);
      return;
    }
    if (name === "Codex entry" && page === "Codex") {
      setEntry(key || "new");
      return;
    }
    setTarget(key);
    show(name);
  }
  function jump(name: string, sub?: string) {
    const navigate = () => {
      setPage(name);
      if (sub) setView(name, sub);
      if (innerWidth <= 940) toggleSide(false);
    };
    if (name === page) navigate();
    else leaveDraft(entryDirty, navigate);
  }
  // Apply an address from Back, Forward or a pasted link. The router has
  // already checked for unsaved drafts.
  function follow(r: Route) {
    show("");
    setPage(r.page);
    if (
      r.page === "Manuscript" &&
      r.item &&
      rows.some((x) => x.scene.id === r.item)
    ) {
      select(r.item);
      localStorage.setItem("scene" + book, r.item);
    }
    if (r.page === "Codex") selectEntry(r.item || "");
    if (r.page === "Board")
      setBoard((b) => ({ ...b, view: r.sub || "Chapters" }));
    const next = routeViews(r);
    setViews((v) => ({ ...v, ...next }));
    if (innerWidth <= 940) toggleSide(false);
  }
  function showEntry(key: string) {
    setEntry(key);
    show("");
    jump("Codex");
  }
  function showLine(line: string, speaker?: string) {
    setGame({ line, speaker });
    show("");
    jump("Game", "Dialogue");
  }
  function assistant(key?: string) {
    if (key !== undefined) setChat(key);
    toggleAI(true);
    setFocus(false);
    if (innerWidth <= 1150) toggleSide(false);
  }
  function replace(project: Project, label: string) {
    setBoard({ view: "Chapters", search: "", status: "" });
    update((copy) => {
      delete copy.maps;
      delete copy.promises;
      delete copy.connections;
      delete copy.relationshipHistory;
      delete copy.game;
      delete copy.templates;
      delete copy.events;
      delete copy.goal;
      delete copy.totalTarget;
      delete copy.deadline;
      delete copy.prompts;
      delete copy.trash;
      delete copy.structures;
      delete copy.assistants;
      delete copy.glossary;
      Object.assign(copy, project);
    });
    setSource({
      mode: project.game?.lines.length ? "Conversation" : "Manuscript",
      first: project.game?.lines[0]?.id || "",
      scene: outline(project)[0].scene.id,
    });
    setNote("");
    setChat("");
    toggleAI(false);
    go(outline(project)[0].scene.id);
    remount((x) => x + 1);
    show("");
    void doc.save(label).catch(() => {});
  }
  return {
    ...doc,
    task,
    compose,
    split,
    splitWith,
    latest,
    rows,
    index,
    row,
    go,
    page,
    board,
    setBoard,
    jump,
    follow,
    view,
    setView,
    entry,
    entryDirty,
    modalDirty,
    setEntry,
    showEntry,
    source,
    setSource,
    game,
    setGame,
    showLine,
    modal,
    open,
    show,
    target,
    side,
    toggleSide,
    sidebarCollapsed,
    collapseSidebar,
    outlineVisible,
    showOutline,
    ai,
    toggleAI,
    replyTarget,
    setReplyTarget,
    chat,
    setChat,
    assistant,
    focus,
    setFocus,
    note,
    setNote,
    replace,
    epoch,
    size,
    resize,
    links,
    setLinks,
  };
}
export type Studio = ReturnType<typeof useStudio>;

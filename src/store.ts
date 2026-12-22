import type { Preset } from "../shared/presets";
import {
  promptBody,
  promptList,
  type Prompt,
  type PromptLists,
} from "../shared/prompts";
import { changeWords, readWords } from "../shared/dictionary";
import policy from "../packaging/standalone/policy.json";
import type { CutSource } from "./Cutscenes";
import { updateCast } from "../shared/conversations";
import type { Editor } from "@tiptap/core";
import { cacheDraft, isUnlocked, openCopy } from "./offline";
import {
  useEffect,
  useRef,
  useState,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
  useEffectEvent,
  useCallback,
} from "react";
import { id, outline, type Project } from "../shared/model.ts";
import { reconcile } from "../shared/merge.ts";
import { diff } from "../shared/patch.ts";
import { leaving } from "./leaving";
import { inlineMedia } from "./media";
import { pressed } from "./desk";
import { sameFrame } from "./frame";
import { channel, leaveDraft, notify } from "./ui";
import { startBook, type Route } from "./route";
export const book = startBook();
export const autosaveChoices = [
  300, 750, 1500, 3000, 5000, 10000, 30000, 60000,
];
/** How long after a change the project is saved, in milliseconds. */
export const autosaveInterval = () =>
  Math.min(
    60000,
    Math.max(300, Number(localStorage.getItem("autosave-ms")) || 750),
  );
export function recentBooks(name: string): string[] {
  try {
    const ids = JSON.parse(localStorage.getItem("visited:" + name) || "[]");
    return Array.isArray(ids)
      ? ids.filter((id) => typeof id === "string").slice(0, 8)
      : [];
  } catch {
    return [];
  }
}
export const writer = () => localStorage.getItem("writer") || "Writer";
export async function api<T = any>(
  path: string,
  method = "GET",
  data?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const binary = data instanceof File,
    body = binary ? data : JSON.stringify(data);
  const r = await fetch("/api/" + path, {
    method,
    signal,
    // The last save of a closing page. Browsers allow 64 KB for these.
    keepalive: leaving && typeof body === "string" && body.length < 20_000,
    headers: {
      "X-Writer": "1",
      "X-Project": book,
      ...(binary && /\.docx$/i.test(data.name) ? { "X-Word": "1" } : {}),
      "Content-Type": binary ? "application/octet-stream" : "application/json",
    },
    body,
  });
  if (r.status === 401) throw Error("Sign in to continue");
  if (r.status === 429) {
    const reason = await r.json().catch(() => null);
    throw Error(reason?.error || "Too many attempts. Try again in a minute.");
  }
  const result = await r.json().catch(() => {
    if (r.ok) throw Error("The server response was incomplete. Please retry.");
    return { error: "Request failed" };
  });
  if (!r.ok)
    throw Object.assign(Error(result.error || "Request failed"), {
      status: r.status,
      // Parts of a backup that this version would drop.
      ...(Array.isArray(result.lost) ? { lost: result.lost } : {}),
    });
  return result;
}
export async function download(project: Project) {
  // Backups embed recordings and portraits so they restore anywhere. If the
  // server is unreachable the references are kept.
  project = await inlineMedia(project);
  const copy = new Blob([JSON.stringify(project, null, 2)], {
    type: "application/json",
  });
  if (window.orchard) {
    // The preview and subsequent import must both fit, including the save envelope.
    if (
      copy.size > policy.importLimit - 1024 ||
      !(await import("../shared/schema.ts")).schema.safeParse(project).success
    )
      throw Error(
        "This project or its media exceeds the portable JSON limits. Save your changes and use Workspace → Back up and restore → Create backup.",
      );
  }
  saveJSON(copy);
}
export function saveJSON(copy: Blob) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(copy);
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
  gameTools?: boolean | null;
  preset?: Preset | null;
  defaultPreset?: Preset | null;
  projectPreset?: Preset | null;
  prompts?: PromptLists;
  /** Words proofreading accepts in every project of this writer. */
  dictionary?: string[];
  rev: number;
  project: Project;
  base?: Project;
  user?: { name: string; role: string };
  /** The server went back to this revision from a later one. */
  restored?: boolean;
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
// Typing changes the document and the save status several times a minute. Both
// live outside React state, so only the components that show them re-render:
// the open page through <Live>, the status through useSaveStatus.
function createDocument(initial: Snapshot) {
  const project = channel(initial.project);
  let frame = initial.project;
  return {
    project,
    // The project for navigation, header and tabs. It stays the same object
    // while only scene text changes.
    frame() {
      if (!sameFrame(frame, project.get())) frame = project.get();
      return frame;
    },
    status: channel(initial.base ? "Saved offline" : "Saved"),
    cursors: channel<Cursor[]>([]),
    // Counts requests to save, for which the result is read out.
    requests: channel(0),
  };
}
export function useDocument(
  initial: Snapshot,
  preset: Preset,
  defaultPreset: Preset = preset,
  projectPreset: Preset | null = null,
  prompts: PromptLists = {},
  dictionary: string[] = [],
) {
  const [store] = useState(() => createDocument(initial));
  const setP = store.project.set,
    setStatus = store.status.set;
  const p = useSyncExternalStore(store.project.subscribe, store.frame);
  const [error, setError] = useState("");
  const [peers, setPeers] = useState<string[]>([]),
    [conflict, setConflict] = useState<Snapshot>();
  const user = initial.user || { name: "owner", role: "owner" },
    cursor = useRef({ scene: "", from: 0, to: 0 });
  const current = useRef(initial.project),
    saved = useRef(initial.base || initial.project),
    rev = useRef(initial.rev);
  const running = useRef<Promise<number> | null>(null);
  // A restored database can reuse revision IDs. Block writes synchronously,
  // including queued timers and visibility changes, until the writer decides.
  // When opened offline, wait for the first live poll to fetch the comparison.
  const restored = useRef<Snapshot | "offline" | undefined>(
    initial.restored ? "offline" : undefined,
  );
  function showRestore(snapshot: Snapshot) {
    const first = !restored.current;
    restored.current = { ...snapshot, restored: true };
    setConflict(restored.current);
    setStatus("Unsaved");
    setError("Compare the restored version before saving.");
    if (first) local(true);
  }
  const timer = useRef<number>(0),
    unsavedSince = useRef(0);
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
  const journalId = useRef("");
  const draftTimer = useRef(0);
  function recordDraft() {
    if (!window.orchard) return;
    clearTimeout(draftTimer.current);
    draftTimer.current = 0;
    const desktop = window.orchard;
    if (current.current === saved.current) {
      const id = journalId.current;
      journalId.current = "";
      if (id)
        void desktop
          .journal(book, { id, clear: true })
          .catch(() => setError("Could not clear the recovery draft."));
      return;
    }
    const id = (journalId.current = crypto.randomUUID());
    void desktop
      .journal(book, { id, project: current.current, rev: rev.current })
      .catch(() =>
        setError("Could not save your recovery draft. Check disk space."),
      );
  }
  const localTimer = useRef(0);
  function cache() {
    return cacheDraft({
      gameTools: preset === "all",
      preset,
      defaultPreset,
      projectPreset,
      prompts,
      dictionary,
      project: current.current,
      rev: rev.current,
      user,
      base: current.current === saved.current ? undefined : saved.current,
      restored: !!restored.current,
    });
  }
  /** Opens the encrypted copy in this browser and keeps it current again. */
  async function reopenOffline(phrase: string) {
    const { snapshot, resume } = await openCopy(phrase, user.name);
    // Everything typed here goes to the server before the copy is opened, so
    // the text on both sides survives if they overlap. Until then the copy on
    // this device stays as it is.
    try {
      do await save();
      while (running.current || pending.current.size);
    } catch (e) {
      if (!(e instanceof TypeError)) throw e;
      throw Error("Connect to the server first to save this tab’s changes.");
    }
    resume();
    const { base, project, rev: from } = snapshot;
    if (!base) return cache();
    if (snapshot.restored) {
      const server = { project: saved.current, rev: rev.current };
      current.current = project;
      saved.current = base;
      rev.current = from;
      setP(project);
      showRestore(server);
      return;
    }
    try {
      current.current = reconcile(base, project, current.current);
    } catch {
      // The server refuses a draft of an older revision, so the writer gets to
      // compare it with the saved text.
      current.current = project;
      saved.current = base;
      rev.current = from;
    }
    setP(current.current);
    void save().catch(() => {});
  }
  function saveNow() {
    store.requests.set(store.requests.get() + 1);
    flushLocal();
    void save().catch(() => {});
  }
  // Encrypting the offline copy is costly on large projects: write only the
  // latest state once edits pause.
  function local(now = false) {
    if (window.orchard) {
      if (now || current.current === saved.current) recordDraft();
      else if (!draftTimer.current)
        draftTimer.current = window.setTimeout(recordDraft, 140);
    }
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
    if (draftTimer.current) recordDraft();
    if (localTimer.current) local(true);
  }
  function acceptRemote(snapshot: Snapshot, discard = false) {
    if (!discard && restored.current) {
      showRestore(snapshot);
      return;
    }
    if (!discard && snapshot.rev <= rev.current) return;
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
    unsavedSince.current = 0;
    if (running.current) await running.current;
    if (running.current) return save(label);
    if (restored.current) {
      setStatus("Unsaved");
      throw Error("Compare the restored version before saving.");
    }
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
        // Text still waiting to be committed must not be replaced below.
        if (result.project) flushEdits();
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
        if (e.status === 409) {
          const latest = await api<Snapshot>("project");
          if (latest.rev <= data.rev) {
            // An earlier database was put back. What this tab shows is no
            // longer on the server, so neither side can be merged safely.
            showRestore(latest);
            throw e;
          }
          if (label !== "Autosave") {
            setError(e.message);
            setStatus("Unsaved");
            throw e;
          }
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
    // Short intervals wait for a pause in typing. Long ones count from the
    // first unsaved change, or steady typing would never be saved.
    const interval = autosaveInterval(),
      now = Date.now();
    unsavedSince.current ||= now;
    timer.current = window.setTimeout(
      () => void save().catch(() => {}),
      interval > 10000
        ? Math.max(0, unsavedSince.current + interval - now)
        : interval,
    );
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
  const write = useEffectEvent(() => void save().catch(() => {}));
  const receive = useEffectEvent(acceptRemote);
  // Readers get a smaller copy. Merging it into a tab opened for writing, or
  // the other way round, would look like deletions.
  const sameAccess = useEffectEvent((role?: string) => {
    if (!role || role === user.role) return true;
    setError("Your access to this project changed. Reload the page.");
    return false;
  });
  const commit = useEffectEvent(() => {
    flushEdits();
    flushLocal();
  });
  const request = useEffectEvent(saveNow);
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
        const comparing = restored.current;
        const data = await api<
          Snapshot & { names: string[]; cursors: Cursor[]; role?: string }
        >(
          "live?" +
            new URLSearchParams({
              client,
              name: writer(),
              scene: cursor.current.scene,
              from: String(cursor.current.from),
              to: String(cursor.current.to),
              rev: String(
                comparing === "offline" ? 0 : (comparing?.rev ?? rev.current),
              ),
            }),
        );
        if (disposed || running.current || comparing !== restored.current)
          return;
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
        if (
          JSON.stringify(store.cursors.get()) !== JSON.stringify(data.cursors)
        )
          store.cursors.set(data.cursors);
        if (!sameAccess(data.role)) return;
        if (data.project) receive(data);
        if (
          !restored.current &&
          isUnlocked() &&
          saved.current !== current.current &&
          Date.now() > retry
        ) {
          retry = Date.now() + 5000;
          write();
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
      commit();
      write();
    };
    function before(e: BeforeUnloadEvent) {
      commit();
      if (current.current !== saved.current) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    function key(e: KeyboardEvent) {
      if (pressed(e, "save")) {
        e.preventDefault();
        request();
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
  }, [store]);
  return {
    p,
    store,
    latest: current,
    acceptRemote,
    error,
    save,
    saveNow,
    update,
    undoable,
    defer,
    flushEdits,
    peers,
    cursor,
    user,
    reopenOffline,
    cache,
    conflict,
    resolve: async (keep: boolean) => {
      if (!conflict) return;
      let target = conflict;
      if (conflict.restored) {
        try {
          target = await api<Snapshot>("project");
        } catch {
          notify(
            "Could not check the restored version. Try again when connected.",
            { tone: "error" },
          );
          return;
        }
        if (!restored.current) return;
        if (
          keep &&
          (target.rev !== conflict.rev ||
            projectJSON(target.project) !== projectJSON(conflict.project))
        ) {
          showRestore(target);
          notify(
            "The server changed again. Compare the updated version before replacing it.",
            { tone: "error" },
          );
          return;
        }
        restored.current = undefined;
      }
      flushEdits();
      if (keep) {
        const local = current.current;
        acceptRemote(target, true);
        current.current = local;
        setP(local);
        await save("Snapshot");
      } else acceptRemote(target, true);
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
const outlines = new WeakMap<Project, ReturnType<typeof outline>>();
/** The outline of a project version, shared by everything that shows it. */
function rowsOf(p: Project) {
  let rows = outlines.get(p);
  if (!rows) outlines.set(p, (rows = outline(p)));
  return rows;
}
function position(p: Project, selected: string) {
  const rows = rowsOf(p);
  const index = Math.max(
    0,
    rows.findIndex((r) => r.scene.id === selected),
  );
  return { rows, index, row: rows[index] };
}
export function saveTools(preset: Preset) {
  return api("writing-tools", "PUT", { preset });
}
export function useStudio(initial: Snapshot, start?: Route) {
  const [task, compose] = useState<Task | null>(null);
  const [split, splitWith] = useState(
    () =>
      localStorage.getItem(
        "split:" + (initial.user?.name || "owner") + ":" + book,
      ) || "",
  );
  useEffect(
    () =>
      localStorage.setItem(
        "split:" + (initial.user?.name || "owner") + ":" + book,
        split,
      ),
    [split, initial.user?.name],
  );
  const [defaultPreset, setDefault] = useState<Preset>(
    initial.defaultPreset ??
      initial.preset ??
      (initial.gameTools === false ? "writing" : "all"),
  );
  const [projectPreset, setOverride] = useState<Preset | null>(
    initial.projectPreset ?? null,
  );
  const preset = projectPreset ?? defaultPreset;
  const gameTools = preset === "all";
  async function changePreset(value: Preset | null, project = false) {
    try {
      if (project) {
        setOverride(value);
        const result = await api("writing-tools", "PUT", {
          scope: "project",
          preset: value,
        });
        if (!Object.hasOwn(result, "projectPreset"))
          throw Error("Server update required");
        setOverride(result.projectPreset);
        if (result.defaultPreset) setDefault(result.defaultPreset);
      } else if (value) {
        setDefault(value);
        await saveTools(value);
      }
    } catch (error) {
      setDefault(defaultPreset);
      setOverride(projectPreset);
      throw error;
    }
    if (
      (project ? (value ?? defaultPreset) : (projectPreset ?? value)) !==
        "all" &&
      page === "Game"
    )
      setPage("Manuscript");
  }
  const [promptLists, setPromptLists] = useState(initial.prompts ?? {});
  const promptQueue = useRef<{ job: Promise<unknown>; lists: PromptLists }>({
    job: Promise.resolve(),
    lists: promptLists,
  });
  /** Save the prompts of this workspace preset, or null for the defaults. */
  async function savePrompts(prompts: Prompt[] | null) {
    const queue = promptQueue.current;
    const next = { ...queue.lists };
    if (prompts) next[preset] = prompts;
    else delete next[preset];
    queue.lists = next;
    setPromptLists(next);
    // Requests go one at a time, so quick changes arrive in order.
    const job = queue.job.then(() =>
      api("prompts", "PUT", { preset, prompts }),
    );
    queue.job = job.catch(() => {});
    try {
      await job;
    } catch (error) {
      notify(
        "Couldn’t save your prompts. " +
          ((error as Error).message || "Try again."),
        { tone: "error" },
      );
      throw error;
    }
  }
  const [dictionary, setDictionary] = useState(initial.dictionary ?? []);
  /** Change the general dictionary. */
  async function saveWords(change: { add?: string[]; remove?: string[] }) {
    setDictionary((list) => changeWords(list, change));
    try {
      const { words } = await api("dictionary", "PUT", change);
      setDictionary(words);
    } catch (error) {
      setDictionary((list) =>
        changeWords(list, { add: change.remove, remove: change.add }),
      );
      notify(
        "Couldn’t save your dictionary. " +
          ((error as Error).message || "Try again."),
        { tone: "error" },
      );
      throw error;
    }
  }
  const doc = useDocument(
    initial,
    preset,
    defaultPreset,
    projectPreset,
    promptLists,
    dictionary,
  );
  const { p, update } = doc;
  const analysisProject = useMemo(
    () => (gameTools ? p : { ...p, game: undefined }),
    [gameTools, p],
  );
  const rows = rowsOf(p);
  const [selected, select] = useState(
    () =>
      (start?.page === "Manuscript" &&
        rows.some((r) => r.scene.id === start.item) &&
        start.item) ||
      localStorage.getItem("scene" + book) ||
      rows.find((r) => r.scene.body.length > 400)?.scene.id ||
      rows[0].scene.id,
  );
  const { index, row } = position(p, selected);
  const [board, setBoard] = useState({
    view: (start?.page === "Board" && start.sub) || "Chapters",
    search: "",
    status: "",
  });
  const [page, setPage] = useState(
    start?.page === "Game" && !gameTools
      ? "Manuscript"
      : start?.page || "Manuscript",
  );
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
  // Proofreading stays open from scene to scene.
  const [proofing, proofread] = useState(false);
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
  const setView = useCallback(
    (section: string, value: string) =>
      setViews((v) => (v[section] === value ? v : { ...v, [section]: value })),
    [],
  );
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
    if (name === "Game" && !gameTools) return;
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
    setPage(r.page === "Game" && !gameTools ? "Manuscript" : r.page);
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
  /** Accept a word in this project, or in all of the writer's projects. */
  async function addWord(word: string, where: "project" | "general") {
    const message = "Added “" + word + "” to the " + where + " dictionary";
    if (where === "project")
      return doc.undoable(message, (copy) => {
        copy.dictionary = changeWords(copy.dictionary ?? [], { add: word });
      });
    await saveWords({ add: [word] });
    notify(message, {
      undo: () => void saveWords({ remove: [word] }).catch(() => {}),
    });
  }
  // Earlier versions kept the writer's words in this browser only.
  const moveWords = useEffectEvent(() => {
    const key = "words:" + doc.user.name,
      words = readWords(localStorage.getItem(key) || "");
    if (words.length)
      void saveWords({ add: words })
        .then(() => localStorage.removeItem(key))
        .catch(() => {});
  });
  useEffect(() => moveWords(), []);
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
      delete copy.categories;
      delete copy.dictionary;
      delete copy.proofLanguages;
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
    analysisProject,
    gameTools,
    preset,
    defaultPreset,
    projectPreset,
    changePreset,
    prompts: promptList(promptLists, preset),
    customPrompts: !!promptLists[preset],
    savePrompts,
    promptBody: (key: string) => promptBody(promptLists, preset, key),
    dictionary,
    saveWords,
    addWord,
    proofing,
    proofread,
    task,
    compose,
    split,
    splitWith,
    selected,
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
/**
 * Renders part of the workspace with the current document. Outside it, the
 * text of scenes in s.p and s.rows can be out of date: the workspace itself
 * doesn't re-render while someone types. s.latest is current everywhere.
 */
export function Live({
  s,
  children,
}: {
  s: Studio;
  children: (s: Studio) => ReactNode;
}) {
  const { project } = s.store;
  const p = useSyncExternalStore(project.subscribe, project.get);
  const live = useMemo(
    () => (p === s.p ? s : { ...s, p, ...position(p, s.selected) }),
    [s, p],
  );
  return children(live);
}
export const useSaveStatus = (s: Studio) =>
  useSyncExternalStore(s.store.status.subscribe, s.store.status.get);
export const useCursors = (s: Studio) =>
  useSyncExternalStore(s.store.cursors.subscribe, s.store.cursors.get);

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
import { change } from "../shared/change.ts";
import type { Editor } from "@tiptap/core";
import type { Person } from "./access";
import { cacheDraft, cacheLastWords, isUnlocked, openCopy } from "./offline";
import {
  useEffect,
  useLayoutEffect,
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
import { copy as clone, same as isEqual } from "../shared/patch.ts";
import { htmlText } from "../shared/text.ts";
import { keep, recallList, recallText } from "./local";
import { leaving } from "./leaving";
import { inlineMedia } from "./media";
import { pressed } from "./desk";
import { sameFrame } from "./frame";
import { remember, t } from "./i18n";
import { createLive, type Cursor } from "./live";
import { createSync, signedOut, type Clock, type LocalCopy } from "./sync";
import { channel, leaveDraft, notify } from "./ui";
import { resend, unsentRooms, type Unsent } from "./unsent";
import { localDay } from "./wordGoals";
import { createWords, type WordChange } from "./words";
import type { Opening } from "./pages";
import { startBook, type Route } from "./route";
import { useSelected, type Source } from "./select";
export const book = startBook();
export const autosaveChoices = [
  300, 750, 1500, 3000, 5000, 10000, 30000, 60000,
];
/** How long after a change the project is saved, in milliseconds. */
export const autosaveInterval = () =>
  Math.min(60000, Math.max(300, Number(recallText("autosave-ms")) || 750));
export const recentBooks = (name: string) =>
  recallList("visited:" + name).slice(0, 8);
export const writer = () => recallText("writer") || "Writer";
type Options = { signal?: AbortSignal; keepalive?: boolean };
/** The most the browser lets a closing page finish sending, with a margin. */
const keepaliveLimit = 60_000;
export async function request<T>(
  path: string,
  method = "GET",
  data?: unknown,
  { signal, keepalive = false }: Options = {},
): Promise<T> {
  const binary = data instanceof File;
  const body = binary ? data : JSON.stringify(data);
  const r = await fetch("/api/" + path, {
    method,
    signal,
    keepalive:
      (keepalive || leaving) &&
      typeof body === "string" &&
      body.length < keepaliveLimit &&
      new TextEncoder().encode(body).length < keepaliveLimit,
    headers: {
      "X-Writer": "1",
      "X-Project": book,
      "Content-Type": binary ? "application/octet-stream" : "application/json",
    },
    body,
  });
  const { status } = r;
  if (status === 401) throw Object.assign(Error(signedOut), { status });
  const result = await r.json().catch(() => {
    if (r.ok)
      throw Object.assign(
        Error("The server response was incomplete. Please retry."),
        { unanswered: true },
      );
    return {
      error:
        status === 429
          ? "Too many attempts. Try again in a minute."
          : "Request failed",
    };
  });
  if (!r.ok) {
    // A sentence with values in it comes with its pattern.
    if (result?.text && result.values) remember(result, result.error);
    const after = r.headers.get("Retry-After");
    throw Object.assign(Error(result?.error || "Request failed"), {
      status,
      // In seconds, or as a date.
      retryAfter:
        Number(after) ||
        Math.max(0, (Date.parse(after || "") - Date.now()) / 1000) ||
        undefined,
      // Parts of a backup that this version would drop.
      ...(Array.isArray(result?.lost) ? { lost: result.lost } : {}),
    });
  }
  return result;
}
export const api = <T = any>(
  path: string,
  method = "GET",
  data?: unknown,
  signal?: AbortSignal,
) => request<T>(path, method, data, { signal });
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
  link.download = "ScriptOrchard-" + today() + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
export type { Cursor };
export type Snapshot = {
  gameTools?: boolean | null;
  preset?: Preset | null;
  defaultPreset?: Preset | null;
  projectPreset?: Preset | null;
  prompts?: PromptLists;
  /** Words proofreading accepts in every project of this writer. */
  dictionary?: string[];
  /** The language of the interface. Null follows the browser. */
  language?: string | null;
  rev: number;
  project: Project;
  base?: Project;
  /** `may` lists what the server allows here, see access.ts. */
  user?: Person;
  /** The server went back to this revision from a later one. */
  restored?: boolean;
  /** Text of shared drafts that wasn't sent yet, in an offline copy. */
  unsent?: Unsent[];
};
export const clock: Clock = {
  now: Date.now,
  random: Math.random,
  after(ms, run) {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
};
/** Keeps the text of a shared draft that was closed before it was sent. */
export function rescueText(sceneId: string, html: string) {
  const s = studioNow(),
    // not translated: saved in the project
    title = "Co-writing, not published";
  s.update((p) => {
    const scene = outline(p).find((r) => r.scene.id === sceneId)?.scene;
    if (scene)
      (scene.drafts ??= []).push({ id: id(), title, body: html, html: true });
    else
      p.snippets.push({
        id: id(),
        title,
        body: htmlText(html),
        pinned: false,
        date: today(),
      });
  });
  notify(
    t(
      "The shared draft was closed before all of your text arrived. Your version is in Drafts of the scene, or in Snippets if the scene is gone.",
    ),
    { seconds: 20 },
  );
}
/** Sends text of shared drafts that an offline copy brought along. */
function sendRest({ unsent = [] }: Snapshot) {
  for (const text of unsent)
    void resend(text, { api: request, clock }, rescueText);
}
/** The recovery journal of the Desktop app, which survives a crash. */
function desktopJournal(desktop: NonNullable<typeof window.orchard>) {
  let last = "";
  return async (copy?: LocalCopy) => {
    if (copy) {
      const { project, rev } = copy;
      last = id();
      await desktop.journal(book, { id: last, project, rev }).catch(() => {
        throw Error("Could not save your recovery draft. Check disk space.");
      });
    } else if (last) {
      const old = last;
      last = "";
      await desktop.journal(book, { id: old, clear: true }).catch(() => {
        throw Error("Could not clear the recovery draft.");
      });
    }
  };
}
// Typing changes the document and the save status several times a minute. Both
// live outside React state, so only the components that show them re-render:
// the open page through <Live>, the status through useSaveStatus.
function createDocument(initial: Snapshot) {
  const user: Person = initial.user || { name: "owner", role: "owner" };
  // What an offline start needs besides the project. Kept current below.
  let extras: Partial<Snapshot> = {};
  const sync = createSync(initial, {
    api: request,
    clock,
    user,
    online: () => navigator.onLine,
    interval: autosaveInterval,
    day: today,
    copy: {
      on: isUnlocked,
      write: (copy) =>
        cacheDraft({ ...extras, ...copy, user, unsent: unsentRooms() }),
      hurry: (copy) => cacheLastWords({ ...copy, unsent: unsentRooms() }),
    },
    journal: window.orchard && desktopJournal(window.orchard),
  });
  let frame = initial.project;
  return {
    sync,
    user,
    project: sync.project,
    /** The newest project. Unlike the one in props it is never out of date. */
    latest: {
      get current() {
        return sync.project.get();
      },
    },
    // The project for navigation, header and tabs. It stays the same object
    // while only scene text changes.
    frame() {
      const now = sync.project.get();
      if (!sameFrame(frame, now)) frame = now;
      return frame;
    },
    status: sync.status,
    cursors: channel<Cursor[]>([]),
    // Counts requests to save, for which the result is read out.
    requests: channel(0),
    keep: (next: Partial<Snapshot>) => void (extras = next),
  };
}
type Document = ReturnType<typeof createDocument>;
/** One name per tab, so that a reload doesn't count as another writer. */
let tab = "";
function tabName() {
  if (tab) return tab;
  // New tabs can inherit sessionStorage from their opener, so reuse the name
  // only on a reload.
  const key = "presence:" + book;
  const navigation = performance.getEntriesByType("navigation")[0] as
    PerformanceNavigationTiming | undefined;
  tab = (navigation?.type === "reload" && sessionStorage.getItem(key)) || id();
  sessionStorage.setItem(key, tab);
  return tab;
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
  const { sync, user, latest } = store;
  useLayoutEffect(() =>
    store.keep({
      gameTools: preset === "all",
      preset,
      defaultPreset,
      projectPreset,
      prompts,
      dictionary,
    }),
  );
  const p = useSyncExternalStore(store.project.subscribe, store.frame);
  const error = useSyncExternalStore(sync.error.subscribe, sync.error.get),
    conflict = useSyncExternalStore(sync.conflict.subscribe, sync.conflict.get);
  const [peers, setPeers] = useState<string[]>([]);
  const cursor = useRef({ scene: "", from: 0, to: 0 });
  const [live] = useState(() => {
    const client = tabName();
    return createLive({
      api,
      clock,
      sync,
      visible: () => document.visibilityState !== "hidden",
      place: () => ({
        client,
        name: writer(),
        scene: cursor.current.scene,
        from: String(cursor.current.from),
        to: String(cursor.current.to),
      }),
      seen(names, cursors) {
        setPeers((old) => (isEqual(old, names) ? old : names));
        if (!isEqual(store.cursors.get(), cursors)) store.cursors.set(cursors);
      },
      stream(on) {
        const events = new EventSource(
          "/api/changes?book=" + encodeURIComponent(book),
        );
        events.onopen = on.opened;
        events.onmessage = (e) => on.event("", e.data);
        events.addEventListener("room", (e) => on.event("room", e.data));
        events.onerror = () =>
          on.failed(events.readyState === EventSource.CLOSED);
        return () => events.close();
      },
    });
  });
  /** Opens the encrypted copy in this browser and keeps it current again. */
  async function reopenOffline(phrase: string) {
    const { copies, resume } = await openCopy(phrase, user.name);
    // Everything typed here goes to the server before the copy is opened, so
    // the text on both sides survives if they overlap. Until then the copy on
    // this device stays as it is.
    try {
      await sync.save();
    } catch (e) {
      if (!(e instanceof TypeError)) throw e;
      throw Error("Connect to the server first to save this tab’s changes.");
    }
    // One that waits for a decision about a restored server comes last, since
    // it is compared as a whole.
    copies.sort((a, b) => Number(!!a.restored) - Number(!!b.restored));
    for (const copy of copies) {
      sync.adopt({ ...copy, restored: !!copy.restored });
      sendRest(copy);
    }
    await resume();
    if (sync.dirty()) void sync.save().catch(() => {});
    else await sync.writeCopy();
  }
  function saveNow() {
    store.requests.set(store.requests.get() + 1);
    sync.flushCopy();
    void sync.save().catch(() => {});
  }
  /** Changes a draft of the project. Everything else stays the same object. */
  function update(recipe: (copy: Project) => void) {
    if (user.role === "viewer") {
      sync.error.set("Your account is read-only.");
      return;
    }
    sync.flushEdits();
    sync.change(change(latest.current, recipe));
  }
  /**
   * Apply a removal and offer Undo. Undo restores the exact earlier project
   * when nothing else changed, otherwise it re-applies only the removed parts.
   * The message can depend on what the recipe did.
   */
  function undoable(
    message: string | (() => string),
    recipe: (copy: Project) => void,
  ) {
    if (user.role === "viewer") return update(recipe);
    sync.flushEdits();
    const before = latest.current;
    update(recipe);
    const after = latest.current;
    if (after === before) return;
    notify(typeof message === "string" ? message : message(), {
      undo: () => {
        sync.flushEdits();
        const now = latest.current;
        let next: Project;
        try {
          next = now === after ? before : reconcile(after, before, now);
        } catch {
          notify(t("Couldn’t undo because the same item changed since."), {
            tone: "error",
          });
          return;
        }
        update((copy) => overwrite(copy, clone(next)));
      },
    });
  }
  const saveByKey = useEffectEvent(saveNow);
  const sendLeft = useEffectEvent(() => sendRest(initial));
  useEffect(() => sendLeft(), []);
  useEffect(() => {
    sync.start();
    live.start();
    const online = () => live.resume();
    const seen = () => {
      if (document.visibilityState === "hidden") sync.leave();
      else live.resume();
    };
    const leave = () => sync.leave();
    function before(e: BeforeUnloadEvent) {
      sync.leave();
      if (!sync.dirty() && !unsentRooms().length) return;
      e.preventDefault();
      e.returnValue = true;
    }
    function key(e: KeyboardEvent) {
      if (pressed(e, "save")) {
        e.preventDefault();
        saveByKey();
      }
    }
    window.addEventListener("online", online);
    window.addEventListener("pageshow", online);
    window.addEventListener("pagehide", leave);
    window.addEventListener("beforeunload", before);
    window.addEventListener("keydown", key);
    document.addEventListener("visibilitychange", seen);
    return () => {
      sync.stop();
      live.stop();
      window.removeEventListener("online", online);
      window.removeEventListener("pageshow", online);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("beforeunload", before);
      window.removeEventListener("keydown", key);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [sync, live]);
  return {
    p,
    store,
    live,
    latest,
    acceptRemote: sync.receive,
    arrivals: sync.arrivals,
    error,
    save: sync.save,
    saveNow,
    update,
    undoable,
    defer: sync.defer,
    flushEdits: sync.flushEdits,
    peers,
    cursor,
    user,
    reopenOffline,
    cache: sync.writeCopy,
    conflict,
    async resolve(keep: boolean) {
      try {
        const problem = await sync.choose(keep);
        if (problem) notify(t(problem), { tone: "error" });
      } catch {
        // The header and the notice bar say why the save failed.
      }
    },
  };
}
/** Replaces everything in a project, also what only one of the two has. */
function overwrite(copy: Project, next: Project) {
  for (const key of Object.keys(copy)) delete (copy as any)[key];
  Object.assign(copy, next);
}
/** The writer's own date, also for words they write late in the evening. */
export const today = () => localDay();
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
/** Everything the workspace works with. Only <Workspace> calls this. */
export function useWorkspace(initial: Snapshot, start?: Route) {
  const [task, compose] = useState<Task | null>(null);
  const [split, splitWith] = useState(() =>
    recallText("split:" + (initial.user?.name || "owner") + ":" + book),
  );
  useEffect(
    () => keep("split:" + (initial.user?.name || "owner") + ":" + book, split),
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
  async function savePrompts(
    change: Prompt[] | null | ((now: Prompt[]) => Prompt[] | null),
  ) {
    const queue = promptQueue.current;
    const prompts =
      typeof change === "function"
        ? change(promptList(queue.lists, preset))
        : change;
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
        t("Couldn’t save your prompts.") +
          " " +
          (t(error as Error) || t("Try again.")),
        { tone: "error" },
      );
      throw error;
    }
  }
  const [words] = useState(() =>
    createWords(initial.dictionary ?? [], (change) =>
      api("dictionary", "PUT", change),
    ),
  );
  const dictionary = useSyncExternalStore(words.list.subscribe, words.list.get);
  /** Change the general dictionary. */
  async function saveWords(change: WordChange) {
    try {
      await words.change(change);
    } catch (error) {
      notify(
        t("Couldn’t save your dictionary.") +
          " " +
          (t(error as Error) || t("Try again.")),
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
      recallText("scene" + book) ||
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
    () => recallText("sidebar-collapsed") === "true",
  );
  const [outlineVisible, setOutlineVisible] = useState(
    () => recallText("outline-hidden") !== "true",
  );
  function showOutline(value: boolean) {
    setOutlineVisible(value);
    keep("outline-hidden", String(!value));
  }
  function collapseSidebar(value: boolean) {
    setSidebarCollapsed(value);
    keep("sidebar-collapsed", String(value));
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
  const [size, resize] = useState(Number(recallText("size")) || 20);
  const [links, setLinks] = useState(recallText("links") === "true");
  function go(key: string) {
    leaveDraft(entryDirty, () => {
      select(key);
      keep("scene" + book, key);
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
  function open(name: Opening, key = "") {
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
      keep("scene" + book, r.item);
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
    if (innerWidth <= 1200) toggleSide(false);
  }
  /** Accept a word in this project, or in all of the writer's projects. */
  async function addWord(word: string, where: "project" | "general") {
    const message =
      where === "project"
        ? t("Added “{word}” to the project dictionary", { word })
        : t("Added “{word}” to the general dictionary", { word });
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
      words = readWords(recallText(key));
    if (words.length)
      void saveWords({ add: words })
        .then(() => localStorage.removeItem(key))
        .catch(() => {});
  });
  useEffect(() => moveWords(), []);
  function replace(project: Project, label: string) {
    setBoard({ view: "Chapters", search: "", status: "" });
    update((copy) => overwrite(copy, clone(project)));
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
  return usePublished({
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
  });
}
// The workspace as components read it through useStudio. Functions keep their
// identity from render to render and always act on the newest workspace.
let published: { get(): unknown } | undefined;
const watchers = new Set<() => void>();
const wake = () => watchers.forEach((l) => l());
function usePublished<T extends { store: Document; p: Project }>(s: T): T {
  const [view] = useState(() => {
    let latest = s,
      whole = s,
      seen: { s: T; p: Project } | undefined;
    const stable = new Map<string, unknown>();
    const steady = (key: string, value: unknown) => {
      if (typeof value !== "function") return value;
      if (!stable.has(key))
        stable.set(key, (...args: unknown[]) => (latest as any)[key](...args));
      return stable.get(key);
    };
    return {
      set: (next: T) => (latest = next),
      /** With the current text, like the studio that <Live> passes on. */
      get() {
        const p = latest.store.project.get();
        if (seen?.s === latest && seen.p === p) return whole;
        seen = { s: latest, p };
        const now =
          p === latest.p
            ? latest
            : { ...latest, p, ...position(p, (latest as any).selected) };
        return (whole = Object.fromEntries(
          Object.entries(now).map(([k, v]) => [k, steady(k, v)]),
        ) as T);
      },
    };
  });
  // Children that render in this pass already read this version. The others
  // hear about it once it is on screen.
  view.set(s);
  published = view;
  useLayoutEffect(wake, [s]);
  useEffect(() => {
    const stop = s.store.project.subscribe(wake);
    return () => void stop();
  }, [s.store]);
  return s;
}
export type Studio = ReturnType<typeof useWorkspace>;
const studio: Source<Studio> = {
  get: () => published!.get() as Studio,
  subscribe(listener) {
    watchers.add(listener);
    return () => watchers.delete(listener);
  },
};
/**
 * Reads part of the workspace, for example `useStudio((s) => s.p.title)`. The
 * component renders again only when that part changes. Functions are always the
 * same ones, so `useStudio((s) => s.open)` never causes a render. A selector
 * that builds a list or an object needs `shallow` as the second argument.
 */
export const useStudio = <T>(
  select: (s: Studio) => T,
  equal?: (a: T, b: T) => boolean,
): T => useSelected(studio, select, equal);
/** The workspace as it is now, for event handlers. Doesn't subscribe. */
export const studioNow = () => studio.get();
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

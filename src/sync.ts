// Keeps the open project and its copy on the server the same. This module has
// no React and no browser in it: requests, time and storage are passed in, so
// tests can run it against a server that fails in every way.
//
// `project` is what the writer sees. `saved` is the revision `rev` as the
// server has it. As long as the two differ, a save is under way or planned,
// except when the server refused the text or a writer has to decide first.

import { cleanProject } from "../shared/clean.ts";
import { decide } from "../shared/conflicts.ts";
import { merge3 } from "../shared/merge.ts";
import { outline, type Project } from "../shared/model.ts";
import {
  apply,
  copy,
  diff,
  digest,
  same,
  share,
  type Op,
} from "../shared/patch.ts";
import { htmlText } from "../shared/text.ts";
import { channel } from "./channel.ts";
import { remember } from "./i18n.ts";

export type Version = { rev: number; project: Project };
export type Answer = Version & {
  /** The server went back to this revision from a later one. */
  restored?: boolean;
};
/** What goes to the encrypted copy or the recovery journal on this device. */
export type LocalCopy = Version & { base?: Project; restored: boolean };
export type Clock = {
  now: () => number;
  /** Between 0 and 1. */
  random: () => number;
  after: (ms: number, run: () => void) => () => void;
};
type Request = <T>(
  path: string,
  method?: string,
  data?: unknown,
  options?: { signal?: AbortSignal; keepalive?: boolean },
) => Promise<T>;
export type Env = {
  /**
   * Rejects with a TypeError when no answer came. Other errors carry the
   * `status`, and `retryAfter` in seconds if the server named a time.
   */
  api: Request;
  clock: Clock;
  user: { name: string; role: string; access?: string };
  online: () => boolean;
  /** How long after a change to save, in milliseconds. */
  interval: () => number;
  /** The writer's own date, for daily goals. */
  day: () => string;
  /** The encrypted copy in this browser. */
  copy: {
    on: () => boolean;
    write: (copy: LocalCopy) => Promise<void>;
    /** Keeps the last changes before it returns, for a page that closes. */
    hurry?: (copy: LocalCopy) => void;
  };
  /** The recovery journal of the Desktop app. Undefined clears it. */
  journal?: (copy?: LocalCopy) => Promise<void>;
};
type Failure = Error & {
  status?: number;
  retryAfter?: number;
  /** The reply was cut off or never came, so the request may have worked. */
  unanswered?: boolean;
  /** Nothing came within the time limit. */
  late?: boolean;
};

const second = 1000,
  longestPause = 30 * second;
export const waitingToSync = "Waiting to sync";
export const signedOut = "Sign in to continue";
// i18n
const accessChanged = "Your access to this project changed. Reload the page.",
  refused =
    "The server can’t store your last change, and nothing after it. Undo that change, or download a copy before you close this page.";
/** Whether the same request can work later, without a change by the writer. */
const passing = (e: Failure) =>
  e.unanswered ||
  e instanceof TypeError ||
  e.status === 408 ||
  e.status === 409 ||
  e.status === 429 ||
  (e.status ?? 0) >= 500;
const mayHaveWorked = (e: Failure) =>
  passing(e) && e.status !== 409 && e.status !== 429;
/** Whether two versions read the same, whatever the server tidied up. */
const reads = (p: Project) =>
  JSON.stringify([
    p.title,
    outline(p).map(({ scene }) => [
      scene.id,
      scene.title,
      htmlText(scene.body),
    ]),
    p.entries.map((e) => [e.id, e.title, e.body]),
  ]);

export function createSync(
  initial: Version & { base?: Project; restored?: boolean },
  env: Env,
) {
  const { api, clock } = env;
  const project = channel(initial.project),
    status = channel(initial.base ? "Saved offline" : "Saved"),
    error = channel(""),
    /** Set while the writer has to choose between two whole versions. */
    conflict = channel<Answer | undefined>(undefined);
  let saved = initial.base ?? initial.project,
    rev = initial.rev,
    running: Promise<unknown> | undefined,
    stopped = false;
  // A restored database can reuse revision numbers. Nothing is written until
  // the writer has decided. "offline" waits for the version to compare with.
  let restored: Answer | "offline" | undefined = initial.restored
    ? "offline"
    : undefined;
  // Why the last save failed, until one works.
  let failure: Failure | undefined = initial.base
      ? Object.assign(Error("Opened offline"), { unanswered: true })
      : undefined,
    failures = 0,
    lastTry = 0,
    notBefore = 0;
  // Versions sent without an answer. One of them may be on the server.
  let sent: { from: number; project: Project }[] = [],
    sending: Project | undefined;
  let copied: Project | undefined = initial.base ? initial.project : undefined;
  let stopSave: (() => void) | undefined,
    stopCopy: (() => void) | undefined,
    stopJournal: (() => void) | undefined,
    unsavedSince = 0;

  const dirty = () => project.get() !== saved;
  // How often the text of a scene came from the server, by its id.
  const arrivals = new Map<string, number>();
  /** Shows a version with changes that were not made in this tab. */
  function bring(next: Project) {
    const shown = new Map(
      outline(project.get()).map(({ scene }) => [scene.id, scene.body]),
    );
    for (const { scene } of outline(next))
      if (shown.has(scene.id) && shown.get(scene.id) !== scene.body)
        arrivals.set(scene.id, (arrivals.get(scene.id) ?? 0) + 1);
    project.set(next);
  }
  const by = () => ({
    author: env.user.name,
    date: new Date(clock.now()).toISOString(),
  });
  const pause = (ms: number) =>
    new Promise<void>((resolve) => clock.after(ms, resolve));

  // Editors commit their text after a short pause instead of on every
  // keystroke, so typing doesn't re-render the whole studio. Anything that
  // reads or replaces the project first flushes these pending commits.
  const pending = new Map<string, () => void>();
  function flushEdits() {
    if (!pending.size) return;
    const commits = [...pending.values()];
    pending.clear();
    for (const commit of commits) commit();
  }
  function defer(key: string, commit: () => void) {
    pending.set(key, commit);
    show();
  }

  /** Works out the word in the header from the state. */
  function show() {
    const waiting = !!failure || !!conflict.get() || !!restored;
    // i18n
    status.set(
      running && !quiet
        ? "Saving…"
        : !dirty() && !pending.size
          ? conflict.get()
            ? "Unsaved"
            : "Saved"
          : !waiting
            ? "Editing…"
            : failure && copied === project.get() && passing(failure)
              ? "Saved offline"
              : env.copy.on() && failure && passing(failure)
                ? "Editing…"
                : "Unsaved",
    );
  }
  // A version from someone else is being looked at. That is not a save.
  let quiet = false;

  // Copies on this device

  const copyNow = (): LocalCopy => ({
    project: project.get(),
    rev,
    base: dirty() ? saved : undefined,
    restored: !!restored,
  });
  let cost = 150;
  async function writeCopy() {
    if (!env.copy.on()) return;
    const version = project.get(),
      start = clock.now();
    await env.copy.write(copyNow());
    cost = clock.now() - start;
    copied = version;
    show();
  }
  function writeJournal() {
    stopJournal?.();
    stopJournal = undefined;
    void env
      .journal?.(dirty() ? copyNow() : undefined)
      .catch(() =>
        error.set("Could not save your recovery draft. Check disk space."),
      );
  }
  // Encrypting the copy is costly on large projects: write only the latest
  // state once edits pause.
  function keepCopy(now = false) {
    if (env.journal) {
      if (now || !dirty()) writeJournal();
      else stopJournal ??= clock.after(140, writeJournal);
    }
    if (!env.copy.on()) return;
    stopCopy?.();
    const write = () => {
      stopCopy = undefined;
      void writeCopy().catch(() =>
        error.set("Could not save your local copy. Check device storage."),
      );
    };
    if (now) write();
    else
      stopCopy = clock.after(Math.min(1500, Math.max(300, 10 * cost)), write);
  }
  /** Writes a pending copy straight away, as the page goes away. */
  function flushCopy() {
    if (stopJournal) writeJournal();
    if (env.copy.on() && (stopCopy || (dirty() && project.get() !== copied)))
      env.copy.hurry?.(copyNow());
    if (stopCopy) keepCopy(true);
  }

  // Changes by the writer

  function change(next: Project) {
    project.set(next);
    keepCopy();
    if (dirty()) plan();
    show();
  }
  function plan() {
    // While the server can't be reached, the next try is planned already.
    if (failure && passing(failure) && stopSave) return;
    stopSave?.();
    // Short intervals wait for a pause in typing. Long ones count from the
    // first unsaved change, or steady typing would never be saved.
    const interval = env.interval(),
      now = clock.now();
    unsavedSince ||= now;
    stopSave = clock.after(
      interval > 10 * second
        ? Math.max(0, unsavedSince + interval - now)
        : interval,
      () => void save().catch(() => {}),
    );
  }

  // Requests

  /** An answer that never comes must not block saving for good. */
  async function request<T>(
    limit: number,
    path: string,
    method?: string,
    data?: unknown,
    keepalive = false,
  ): Promise<T> {
    const controller = new AbortController();
    let cancel = () => {};
    const late = new Promise<never>((_, reject) => {
      cancel = clock.after(limit, () => {
        reject(
          Object.assign(Error("The server took too long to answer."), {
            unanswered: true,
            late: true,
          }),
        );
        controller.abort();
      });
    });
    try {
      const reply = api<T>(path, method, data, {
        signal: controller.signal,
        keepalive,
      });
      reply.catch(() => {});
      return await Promise.race([reply, late]);
    } finally {
      cancel();
    }
  }
  type Reply = { rev: number; project?: Project };
  async function put(label: string, next: Project): Promise<Reply> {
    const send = (body: { patch: Op[] } | { project: Project }) =>
      request<Reply>(
        "patch" in body ? 60 * second : 300 * second,
        "project",
        "PUT",
        { rev, ...body, label, account: env.user.name, day: env.day() },
        // The browser finishes a small one even if the page closes.
        "patch" in body,
      );
    // Send only what changed since the last saved revision. Imports and
    // restores replace the project, so they send it whole.
    if (label !== "Import" && label !== "Restore")
      try {
        return await send({ patch: diff(saved, next) });
      } catch (e) {
        // A patch the server can't apply falls back to the whole project.
        if ((e as Failure).status !== 400) throw e;
      }
    return send({ project: next });
  }
  /** The newest version on the server, as changes to `saved` when it can. */
  async function newest(known?: Changes): Promise<Version> {
    const base = saved,
      from = rev;
    const reply = known ?? (await changes(from));
    if (reply?.patch && reply.from === from)
      try {
        const next = apply(base, reply.patch);
        if (digest(next) === reply.sum)
          return { rev: reply.rev, project: next };
      } catch {
        // It doesn't fit. Ask for everything below.
      }
    else if (reply?.project)
      return { rev: reply.rev, project: share(base, reply.project) };
    const all = await load();
    return { rev: all.rev, project: share(base, all.project) };
  }
  type Changes = { rev: number; from?: number; patch?: Op[]; sum?: number } & {
    project?: Project;
    role?: string;
  };
  /**
   * Readers get a smaller copy. In a tab that was opened for writing, or the
   * other way round, it would look like deletions.
   */
  function sameAccess(role?: string, access?: string) {
    const { user } = env;
    // Commenters get more than viewers, although both only read.
    const other =
      role === "viewer" && access && user.access && access !== user.access;
    if (!role || (role === user.role && !other)) return true;
    error.set(accessChanged);
    return false;
  }
  function checked<T>(reply: T, role?: string) {
    if (sameAccess(role)) return reply;
    throw Object.assign(Error(accessChanged), { status: 403 });
  }
  /** The newest version, whole. */
  async function load(): Promise<Version> {
    const reply = await request<Version & { user?: { role?: string } }>(
      300 * second,
      "project",
    );
    return checked(reply, reply.user?.role);
  }
  let whole = false;
  /** What changed since a revision, or nothing if the server can't tell. */
  async function changes(from: number): Promise<Changes | undefined> {
    if (whole || from < 1) return;
    let reply: Changes;
    try {
      reply = await request(60 * second, "project/changes?from=" + from);
    } catch (error) {
      const e = error as Failure;
      // Without an answer the whole project won't come either.
      if (passing(e) || e.status === 401) throw e;
      if (e.status === 404) whole = true;
      return;
    }
    if (Number.isInteger(reply?.rev)) return checked(reply, reply.role);
  }

  /**
   * After a lost reply, one of my versions may be on the server, perhaps with
   * changes by someone else on top. Continuing from it means that my own text
   * isn't mistaken for theirs.
   */
  async function recognise(latest: Version) {
    const mine = (stored: Project) => {
      const found =
        sent.findLast((x) => same(x.project, stored)) ??
        sent.findLast((x) => same(cleanProject(x.project, saved), stored));
      return found && { project: found.project, stored };
    };
    let found = mine(latest.project),
      at = latest.rev;
    if (!found)
      try {
        const rows = await request<{ id: number }[]>(60 * second, "history");
        const first = rows
          .map((x) => x.id)
          .filter((x) => x > sent[0].from && x < latest.rev)
          .sort((a, b) => a - b)[0];
        if (first) {
          const old = await request<Version>(60 * second, "history/" + first);
          found = mine(old.project);
          at = first;
        }
      } catch (e) {
        if (passing(e as Failure) || (e as Failure).status === 401) throw e;
      }
    sent = [];
    if (found) settle(found.project, found.stored, at);
  }
  /**
   * The server has what was sent, as revision `at`. `stored` can differ from
   * it: cleaner text, references to media, names of authors. Where something
   * was typed there meanwhile, that stays, since only one writer is involved.
   * The server tidies it with the next save.
   */
  function settle(sent: Project, stored: Project, at: number) {
    flushEdits();
    rev = at;
    saved = share(sent, stored);
    if (saved === sent) return;
    const typed = project.get();
    if (typed === sent) return bring(saved);
    const merged = merge3(sent, typed, saved, by());
    let next = merged.project;
    if (merged.conflicts.length) {
      next = copy(next);
      const trash = next.trash && [...next.trash];
      for (const { id } of merged.conflicts) decide(next, id, "mine");
      // What the writer deleted is in the trash already.
      if (trash) next.trash = trash;
      else delete next.trash;
    }
    bring(same(next, saved) ? saved : share(typed, next));
  }
  /** Brings a newer version together with what the writer has. */
  function combine(latest: Version) {
    flushEdits();
    const mine = project.get();
    let next = merge3(saved, mine, latest.project, by()).project;
    if (next !== latest.project && same(next, latest.project))
      next = latest.project;
    rev = latest.rev;
    saved = latest.project;
    bring(next);
    keepCopy();
  }
  async function absorb(latest: Version) {
    const reused = latest.rev === rev && !same(latest.project, saved);
    if (
      latest.rev < rev ||
      (reused && reads(latest.project) !== reads(saved))
    ) {
      if (env.user.role === "viewer" && !dirty()) {
        // Someone who can't write has nothing to compare.
        ({ rev, project: saved } = latest);
        bring(saved);
        return;
      }
      // An earlier database was put back. What this tab shows is no longer on
      // the server, so neither side can be merged safely.
      showRestore(latest);
      throw Error("Compare the restored version before saving.");
    }
    if (sent.length) await recognise(latest);
    if (latest.rev === rev && !reused) return;
    try {
      combine(latest);
    } catch {
      // Not expected. Keep both versions whole instead of guessing.
      conflict.set(latest);
      throw Error("Your draft and the server’s version don’t fit together.");
    }
  }
  /**
   * After the connection was gone, checks that revision `rev` still holds what
   * this tab thinks it does. A restored database can use the number again, and
   * changes sent to another text than they were made for would garble it.
   */
  async function compare() {
    const reply = await changes(rev);
    if (!reply || (reply.rev === rev && reply.sum === digest(saved))) return;
    await absorb(await newest(reply));
  }

  // Saving

  async function attempt(label: string) {
    let mended = false;
    for (let round = 0; ; round++) {
      flushEdits();
      if (!dirty() && label === "Autosave") return;
      const next = project.get();
      lastTry = clock.now();
      try {
        if (!round && failure && passing(failure)) {
          await compare();
          if (project.get() !== next) continue;
        }
        sending = next;
        const reply = await put(label, next);
        sent = [];
        settle(next, reply.project ?? next, reply.rev);
        return;
      } catch (error) {
        const e = error as Failure;
        if (mayHaveWorked(e)) {
          if (dirty() && !sent.some((x) => x.project === next))
            sent.push({ from: rev, project: next });
          if (sent.length > 12) sent.splice(1, 1);
          // A connection that drops for a moment is no reason to worry anyone.
          if (round || e.late || !env.online() || failure) throw e;
          await pause(250 + 250 * clock.random());
          continue;
        }
        // One id used twice would keep every later word from being stored.
        if (e.status === 400 && !mended) {
          const repair = await import("../shared/mend.ts").catch(() => {});
          flushEdits();
          const fixed = repair?.mend(project.get()) ?? project.get();
          mended = fixed !== project.get();
          if (!mended) throw e;
          bring(fixed);
          continue;
        }
        if (e.status !== 409 || round > 5) throw e;
        await absorb(await newest());
      }
    }
  }
  let queued: Promise<number> | undefined;
  function save(label = "Autosave"): Promise<number> {
    flushEdits();
    stopSave?.();
    stopSave = undefined;
    unsavedSince = 0;
    if (!running || label !== "Autosave") return write(label);
    // One autosave waits for the request under way, however much is typed.
    return (queued ??= write(label).finally(() => (queued = undefined)));
  }
  async function write(label: string): Promise<number> {
    const before = failure;
    while (running) await running.catch(() => {});
    // The next try is planned. A save asked for by the writer has its own.
    if (
      label === "Autosave" &&
      failure &&
      failure !== before &&
      passing(failure)
    )
      throw failure;
    if (restored || conflict.get()) {
      show();
      throw Error(
        restored
          ? "Compare the restored version before saving."
          : "Choose which version to keep before saving.",
      );
    }
    if (dirty() || label !== "Autosave") {
      let reported: Promise<void> | undefined;
      try {
        await alone(() =>
          attempt(label).catch((e) => {
            reported = failed(e);
            throw e;
          }),
        );
      } catch (e) {
        await reported;
        throw e;
      }
    }
    recovered();
    keepCopy();
    show();
    return dirty() ? save() : rev;
  }
  /** The server answered as it should. */
  function recovered() {
    if (!restored && (failure || !conflict.get())) error.set("");
    failure = undefined;
    failures = notBefore = 0;
  }
  /** Runs one exchange with the server at a time. */
  async function alone(run: () => Promise<void>, unseen = false) {
    const job = run().finally(() => {
      running = sending = undefined;
      quiet = false;
      show();
    });
    running = job;
    quiet = unseen;
    show();
    await job;
  }
  async function failed(e: Failure) {
    if (restored) return show();
    failure = e;
    if (!passing(e)) {
      if (e.status === 413 && e.message === "Request failed")
        e.message =
          "This change is too large for the server. Download a copy and split the project.";
      if (e.status === 400) e.message = refused;
      error.set(e.message);
      show();
      return;
    }
    const wait = Math.max(
      Math.min(longestPause, second * 2 ** failures++) *
        (0.5 + clock.random() / 2),
      Math.min(600, e.retryAfter ?? 0) * second,
    );
    if (e.retryAfter) notBefore = clock.now() + wait;
    retryAfter(wait);
    if (env.copy.on())
      try {
        await writeCopy();
      } catch {
        error.set("Local storage failed. Download a copy before closing.");
        show();
        return;
      }
    // A later edit or a save that worked may have come in between.
    if (failure !== e) return;
    error.set(
      copied === project.get()
        ? waitingToSync
        : e.status === 409
          ? "Others are saving at the same time. Your changes stay in this tab and are saved shortly."
          : e.status === 429
            ? remember({
                text: {
                  one: "The server asks for a pause. Your changes stay in this tab and are saved in about {n} second.",
                  other:
                    "The server asks for a pause. Your changes stay in this tab and are saved in about {n} seconds.",
                },
                values: { n: Math.ceil(wait / second) },
              })
            : e.status === 500
              ? "The server couldn’t save your changes. They stay in this tab, and saving is tried again."
              : env.online()
                ? "Can’t reach the server. Your changes stay in this tab and are saved as soon as it answers."
                : "You’re offline. Your changes stay in this tab and are saved once you’re connected.",
    );
    show();
  }
  function retryAfter(ms: number) {
    stopSave?.();
    if (stopped) return;
    stopSave = clock.after(ms, () => void save().catch(() => {}));
  }
  /**
   * Something suggests the server can be reached again: the browser is back
   * online, the tab is back, the live connection opened. `sure` skips the pause
   * between tries, but never one the server asked for.
   */
  function wake(sure = true) {
    if (!dirty() || running || restored || conflict.get()) return;
    if (failure && !passing(failure) && failure.status !== 401) return;
    const now = clock.now();
    if (now < notBefore) return;
    if (
      !sure &&
      now - lastTry < Math.min(longestPause, second * 2 ** failures) / 4
    )
      return;
    void save().catch(() => {});
  }

  // Versions from the server

  function showRestore(latest: Version) {
    const first = !restored;
    restored = { ...latest, restored: true };
    conflict.set(restored);
    error.set("Compare the restored version before saving.");
    show();
    if (first) keepCopy(true);
  }
  /** Takes in a newer version, for example a draft published by this tab. */
  async function receive(latest: Version) {
    while (running) await running.catch(() => {});
    if (restored) return showRestore(latest);
    if (latest.rev > rev) await take(() => absorb(latest));
  }
  /** Brings in what others wrote. The writer sees no save in the header. */
  async function take(run: () => Promise<void>) {
    try {
      await alone(run, true);
    } catch (error_) {
      const e = error_ as Failure;
      // A lost connection is not worth a message until something can't be saved.
      show();
      if (restored) return;
      if (!passing(e) && e.status !== 401) error.set(e.message);
      throw e;
    }
    // The server answers again.
    if (failure && passing(failure) && clock.now() >= notBefore) recovered();
    if (dirty() && !stopSave) plan();
    show();
  }
  /** Checks after a gap in the connection that this tab is up to date. */
  async function verify() {
    if (running || stopped || conflict.get()) return;
    await take(compare);
  }
  /** The server's newest revision is `now`. Fetches it if that is news. */
  async function hear(now: number) {
    if (running || stopped) return;
    const comparing = restored;
    if (comparing) {
      if (comparing !== "offline" && comparing.rev === now) return;
      const latest = await load();
      if (restored === comparing) showRestore(latest);
      return;
    }
    if (now === rev || conflict.get()) return;
    const from = rev;
    const latest = await newest();
    // A save finished meanwhile, or is under way. Its answer is newer.
    if (running || stopped || rev !== from || latest.rev === rev) return;
    await take(() => absorb(latest));
  }
  /**
   * Loads the server's version, or replaces it with this one. Answers with
   * what went wrong, in English.
   */
  async function choose(keep: boolean): Promise<string | undefined> {
    const shown = conflict.get();
    if (!shown) return;
    let target: Version = shown;
    if (restored) {
      try {
        target = await load();
      } catch {
        // i18n
        return "Could not check the restored version. Try again when connected.";
      }
      if (!restored) return;
      if (
        keep &&
        (target.rev !== shown.rev || !same(target.project, shown.project))
      ) {
        showRestore(target);
        // i18n
        return "The server changed again. Compare the updated version before replacing it.";
      }
    }
    flushEdits();
    restored = undefined;
    conflict.set(undefined);
    failure = undefined;
    sent = [];
    error.set("");
    rev = target.rev;
    saved = target.project;
    if (!keep) project.set(target.project);
    keepCopy();
    show();
    if (keep) await save("Snapshot");
  }
  /**
   * Adds the changes of a copy that was left on this device. Text that is on
   * the server or in this tab stays.
   */
  function adopt(copy: LocalCopy) {
    if (!copy.base) return;
    if (copy.restored) {
      const server = { project: saved, rev };
      saved = copy.base;
      rev = copy.rev;
      project.set(copy.project);
      showRestore(server);
      return;
    }
    flushEdits();
    const now = project.get();
    const next = merge3(copy.base, copy.project, now, by()).project;
    change(same(next, now) ? now : next);
  }

  show();
  return {
    project,
    status,
    error,
    conflict,
    get rev() {
      return rev;
    },
    get saved() {
      return saved;
    },
    get restored() {
      return !!restored;
    },
    get busy() {
      return !!running;
    },
    dirty,
    /**
     * A number that grows when the text of this scene changes on the server.
     * An editor compares it to tell the words of others from its own.
     */
    arrivals: (scene: string) => arrivals.get(scene) ?? 0,
    defer,
    flushEdits,
    change,
    save,
    receive,
    hear,
    sameAccess,
    verify,
    wake,
    choose,
    adopt,
    writeCopy,
    /** Something else that belongs to the copy on this device changed. */
    keepCopy: () => keepCopy(),
    flushCopy,
    /** Sends what an offline start brought along. */
    start() {
      stopped = false;
      if (dirty() && !restored) retryAfter(0);
    },
    /** The page is hidden or closed. This may be the last chance to save. */
    leave() {
      flushEdits();
      flushCopy();
      if (!dirty() || restored || conflict.get()) return;
      if (clock.now() < notBefore) return;
      const next = project.get();
      if (!running) return void save().catch(() => {});
      if (next === sending) return;
      // The queue may end with the page. The server stores only one of two
      // requests for the same revision, and `sent` tells which it was.
      sent.push({ from: rev, project: next });
      void put("Autosave", next).catch(() => {});
    },
    stop() {
      stopped = true;
      stopSave?.();
    },
  };
}
export type Sync = ReturnType<typeof createSync>;

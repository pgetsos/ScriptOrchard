// The book on the reading page: getting in, loading it and hearing about
// changes. The page works with a reader link or with somebody's account.
import type { Ability } from "../server/access";
import type { About } from "../shared/comments";
import { apply, digest, type Op } from "../shared/patch";
import type { Book } from "../shared/reading";
import { createTalk, type Draft } from "./comments";
import { remember } from "./i18n";
import { linkToken } from "./linkToken";
import { channel } from "./ui";

export type Opened = {
  state: "open";
  rev: number;
  book: Book;
  user: { name: string; may: Ability[] };
  /** When the link ends. */
  expires?: number;
  /** The connection is gone, so the text may be old. */
  away?: boolean;
};
export type Status =
  | { state: "loading" }
  /** The link asks who is reading, or for its passcode. */
  | { state: "door"; needs: { name: boolean; passcode: boolean } }
  /** In English: this can happen before the language is there. */
  | { state: "closed"; title: string; message: string; signIn?: boolean }
  | Opened;
type Answer = Omit<Opened, "state" | "book"> &
  ({ project: Book } | { from: number; patch: Op[]; sum: number });

export const status = channel<Status>({ state: "loading" });

const asked = new URLSearchParams(location.search);
let link = asked.get("link") ?? "";
const project = asked.get("book") || "main";
const account = asked.has("book");
/** Where the browser keeps what belongs to this book. */
export const shelf = () => (link ? "link:" + link : project);
/** The part of an address that says who is asking, where headers can't. */
export const pass = () =>
  link ? "link=" + link : "book=" + encodeURIComponent(project);

class Refused extends Error {
  status: number;
  /** What became of the link. */
  state?: string;
  constructor(message: string, status: number, state?: string) {
    super(message);
    this.status = status;
    this.state = state;
  }
}
async function call(path: string, method = "GET", data?: unknown) {
  const response = await fetch("/api/" + path, {
    method,
    headers: {
      "X-Writer": "1",
      ...(link ? { "X-Link": link } : { "X-Project": project }),
      ...(data === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const answer = await response.json().catch(() => ({}));
  // A sentence with values in it comes with its pattern.
  if (answer.text && answer.values) remember(answer, answer.error);
  if (!response.ok)
    throw new Refused(
      answer.error || "The server could not answer. Try again in a moment.",
      response.status,
      answer.state,
    );
  return answer;
}

const kept = linkToken("reader-link", "/read");
let token = "";
/** Shows the token to the server, with what the link asks for. */
export async function enter(answers: { name?: string; passcode?: string }) {
  try {
    const answer = await call("link", "POST", { token, ...answers });
    if (answer.needs)
      return void status.set({ state: "door", needs: answer.needs });
    link = answer.link;
    token = "";
    kept.drop();
    history.replaceState(null, "", "/read?link=" + link);
  } catch (e) {
    if (!(e instanceof Refused && e.status === 401)) throw e;
    token = "";
    kept.drop();
    return close(e);
  }
  await load();
}
// i18n
const titles: Record<string, string> = {
  expired: "This link has expired",
  revoked: "This link has ended",
  unknown: "This link doesn’t work",
  signedOut: "Sign in to read",
  refused: "You can’t read this",
};
/** What the page says instead of the book. */
// i18n
const messages = {
  forgotten: {
    title: "Open your link again",
    message:
      "This browser doesn’t know you anymore. Open the link you were given once more.",
  },
  signedOut: {
    message:
      "Sign in to Script Orchard in this browser, then open this page again.",
  },
  left: {
    title: "This browser no longer has your link",
    message: "Open the link again to go on reading.",
  },
  failed: {
    title: "The book couldn’t open",
    message: "The server did not answer. Check your connection and reload.",
  },
  noLink: {
    title: "This page needs a link",
    message:
      "Open the link you were given. Copy all of it if you paste it into the address bar.",
  },
};
function close(e: Refused) {
  stream?.close();
  if (e.state === "unknown" && link)
    return status.set({ state: "closed", ...messages.forgotten });
  const signedOut = e.status === 401 && !e.state;
  status.set({
    state: "closed",
    title:
      titles[e.state ?? ""] ??
      (e.status === 401 ? titles.signedOut : titles.refused),
    message: signedOut ? messages.signedOut.message : e.message,
    signIn: !e.state,
  });
}

/** Readers of a busy project get its changes together, this far apart. */
const pace = 8000;
let next = 0,
  due = Infinity,
  timer: ReturnType<typeof setTimeout> | undefined;
/** Gets what is new soon. Not all readers ask at the same moment. */
function loadSoon(wait = Math.max(next - Date.now(), Math.random() * 1000)) {
  if (Date.now() + wait >= due) return;
  due = Date.now() + wait;
  clearTimeout(timer);
  timer = setTimeout(() => {
    due = Infinity;
    void load();
  }, wait);
}

let loading: Promise<void> | undefined,
  again = false;
/** Gets what is new. Calls that come together share one request. */
export function load(): Promise<void> {
  if (loading) again = true;
  return (loading ??= (async () => {
    try {
      do {
        again = false;
        await fetchBook();
      } while (again);
    } finally {
      loading = undefined;
    }
  })());
}
async function fetchBook(whole = false): Promise<void> {
  next = Date.now() + pace;
  const now = status.get(),
    old = now.state === "open" ? now : undefined;
  try {
    const { rev, user, expires, ...rest }: Answer = await call(
      "reading" + (old && !whole ? "?from=" + old.rev : ""),
    );
    let book: Book;
    if ("project" in rest) book = rest.project;
    else {
      book = (
        rest.patch.length ? apply(old!.book, rest.patch) : old!.book
      ) as Book;
      if (digest(book) !== rest.sum) return fetchBook(true);
    }
    status.set({ state: "open", rev, book, user, expires });
    listen();
  } catch (e) {
    if (e instanceof Refused && [401, 403, 404].includes(e.status)) close(e);
    // What was read stays on the page while the server is away.
    else if (old) {
      status.set({ ...old, away: true });
      loadSoon(20000 + Math.random() * 10000);
    } else throw e;
  }
}

let stream: EventSource | undefined;
/** Hears from the server when the writers changed something. */
function listen() {
  if (stream && stream.readyState !== EventSource.CLOSED) return;
  stream = new EventSource("/api/changes?" + pass());
  stream.onmessage = () => loadSoon();
  stream.onopen = () => {
    const now = status.get();
    if (now.state === "open" && now.away) void load();
  };
  stream.onerror = () => {
    // The browser tries again by itself unless the server refused.
    if (stream?.readyState === EventSource.CLOSED) loadSoon(1000);
  };
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && status.get().state === "open") void load();
});

/** Ends the visit in this browser, for a computer that others use too. */
export async function leave() {
  await call("link", "DELETE");
  stream?.close();
  try {
    localStorage.removeItem(places);
  } catch {
    // Nothing was kept.
  }
  status.set({ state: "closed", ...messages.left });
}
export async function start() {
  try {
    token = kept.take();
    if (token) await enter({});
    else if (link || account) await load();
    else status.set({ state: "closed", ...messages.noLink });
  } catch {
    status.set({ state: "closed", ...messages.failed });
  }
}
/** Unsent comments. They survive when a telephone puts the page to sleep. */
class Kept extends Map<string, Draft> {
  #name: string;
  constructor(name: string) {
    super();
    this.#name = name;
    try {
      const saved = JSON.parse(sessionStorage.getItem(name) ?? "[]");
      for (const [key, draft] of saved) super.set(key, draft);
    } catch {
      // Nothing usable was kept.
    }
  }
  #save() {
    try {
      sessionStorage.setItem(this.#name, JSON.stringify([...this]));
    } catch {
      // It still lasts as long as the page.
    }
  }
  override set(key: string, draft: Draft) {
    super.set(key, draft);
    this.#save();
    return this;
  }
  override delete(key: string) {
    const had = super.delete(key);
    this.#save();
    return had;
  }
}
export const openTalk = () =>
  createTalk({
    drafts: new Kept("unsent:" + shelf()),
    accept: () => {},
    async request(method, data) {
      const answer: About & { rev: number } = await call(
        "comments",
        method,
        data && { ...data, brief: true },
      );
      const now = status.get();
      if (now.state === "open" && answer.rev > now.rev) await load();
      return answer;
    },
  });

/** Where somebody stopped reading: a paragraph of a scene. */
export type Place = { chapter: string; scene: string; paragraph: number };
const places = "reading-places";
type Saved = Record<string, Place & { at: number }>;
function saved(): Saved {
  try {
    const all = JSON.parse(localStorage.getItem(places) ?? "{}");
    return all && typeof all === "object" ? all : {};
  } catch {
    return {};
  }
}
export const lastPlace = (): Place | undefined => saved()[shelf()];
export function keepPlace(place: Place) {
  const all = Object.entries({
    ...saved(),
    [shelf()]: { ...place, at: Date.now() },
  });
  all.sort(([, a], [, b]) => b.at - a.at);
  try {
    localStorage.setItem(
      places,
      JSON.stringify(Object.fromEntries(all.slice(0, 50))),
    );
  } catch {
    // The page works without it.
  }
}

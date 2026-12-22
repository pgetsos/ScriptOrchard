import { recall, upToDate } from "./generation";
import { api, book, type Studio } from "./store";
import { channel } from "./ui";
import type { Job, Stats, Work } from "./workTasks";

// The generation queue on the server, as this tab last saw it. The Workshop
// page shows it, and the automatic team in the background adds to it.

/** Every answer from the server, or undefined before the first. */
export const queue = channel<
  { jobs: Job[]; paused: boolean; stats: Stats[] } | undefined
>(undefined);
/** The latest message for the Workshop page. */
export const note = channel("");
/** The exact prompt someone asked to see. */
export const preview = channel("");
/** One submission at a time, so nothing is queued twice. */
export const submitting = channel(false);
/** Why the automatic team is behind, or "". */
export const delayed = channel("");
/** The model that receives changed scenes, or "" while that is off. */
const autoKey = (user: string) => "auto-team:" + book + ":" + user;
export const automatic = channel("");
export const readAutomatic = (user: string) =>
  automatic.set(localStorage.getItem(autoKey(user)) || "");
export function setAutomatic(user: string, model: string) {
  localStorage.setItem(autoKey(user), model);
  automatic.set(model);
}

async function perform(action: string, data: object) {
  const r = await api(
    "jobs",
    action === "list" ? "GET" : "POST",
    action === "list" ? undefined : { action, ...data },
  );
  if (r.messages)
    preview.set(
      r.messages
        .map((m: any) => m.role.toUpperCase() + "\n" + m.content)
        .join("\n\n"),
    );
  else queue.set(r);
}
/** Changes the queue, or reads it. */
export async function run(action = "list", data: object = {}) {
  try {
    await perform(action, data);
  } catch (e: any) {
    note.set(e.message);
  }
}
/** The server takes up to 500 requests at once. */
const batch = 200;
/** Sends work to the queue. Throws, with a message, unless all of it arrived. */
export async function send(
  s: Studio,
  tasks: Work[],
  model: string,
  { memory = false, show = false } = {},
) {
  const { signal } = new AbortController();
  submitting.set(true);
  try {
    // A preview shows the first request only.
    const wanted = show ? tasks.slice(0, 1) : tasks,
      work: (Work & { memory?: string })[] = [];
    for (const t of wanted) {
      const hits =
        memory && !t.line
          ? await upToDate(s, signal, (rev) =>
              recall((t.source || t.prompt).slice(0, 800), rev, t.scene),
            )
          : null;
      work.push({
        ...t,
        memory: hits?.hits
          .map((h) => h.label + "\n" + h.text)
          .join("\n\n")
          .slice(0, 7500),
      });
    }
    for (let i = 0; i < work.length; i += batch)
      try {
        await upToDate(s, signal, (rev) =>
          perform(show ? "preview" : "enqueue", {
            tasks: work.slice(i, i + batch),
            rev,
            model,
          }),
        );
      } catch (e: any) {
        throw i
          ? Error(
              i + " of " + work.length + " requests submitted. " + e.message,
            )
          : e;
      }
    note.set(
      show
        ? "Preview ready"
        : work.length === 1
          ? "1 request submitted"
          : work.length + " requests submitted",
    );
  } finally {
    submitting.set(false);
  }
}
/** The same, with any problem in the message of the Workshop page. */
export async function submit(...work: Parameters<typeof send>) {
  if (submitting.get()) return;
  try {
    await send(...work);
  } catch (e: any) {
    note.set(e.message);
  }
}

// Tells the owner about a new release. Off until the owner turns it on, since
// it is the only request the server makes for itself.
import type { DatabaseSync } from "node:sqlite";
import pkg from "../package.json" with { type: "json" };
import type { Outbound } from "./outbound.ts";
import { settings } from "./settings.ts";

const DAY = 86400000,
  HOUR = 3600000;
const project = "pgetsos/ScriptOrchard";
export const releaseFeed = `https://api.github.com/repos/${project}/releases/latest`;

/** Compares the numbers of releases such as 0.13.0. */
export function newer(version: string, installed: string) {
  const read = (text: string) =>
    /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(text)?.slice(1).map(Number);
  const a = read(version),
    b = read(installed);
  if (!a || !b) return false;
  const i = a.findIndex((n, at) => n !== b[at]);
  return i >= 0 && a[i] > b[i];
}

type State = { checked?: number; latest?: string; error?: string };

export function updates(
  db: DatabaseSync,
  { send }: Pick<Outbound, "send">,
  on: () => boolean,
  { url = releaseFeed, installed = pkg.version, allowPrivate = false } = {},
) {
  const { read, write } = settings(db);
  const state = () => read<State>("updates") ?? {};
  async function check(signal?: AbortSignal, now = Date.now()) {
    const { latest } = state();
    try {
      const { status, body } = await send({
        url: new URL(url),
        headers: { Accept: "application/vnd.github+json" },
        most: 512 * 1024,
        allowPrivate,
        signal,
      });
      if (status !== 200)
        // not translated: it is kept as a text
        throw Error(`The list of releases answered with ${status}.`);
      const tag = String(JSON.parse(body.toString())?.tag_name);
      if (!/^v?\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(tag))
        throw Error("The list of releases could not be read.");
      write("updates", { checked: now, latest: tag.replace(/^v/, "") });
    } catch (error) {
      if (signal?.aborted) return;
      const message =
        error instanceof SyntaxError
          ? "The list of releases could not be read."
          : (error as Error).message;
      write("updates", { checked: now, latest, error: message });
    }
  }
  return {
    check,
    /** Checks once a day, and sooner after a failure. */
    async due(signal: AbortSignal, now: number) {
      if (!on()) return;
      const { checked = 0, error } = state();
      if (now - checked >= (error ? 6 * HOUR : DAY) || checked > now)
        await check(signal, now);
    },
    status() {
      const { checked, latest, error } = on() ? state() : {};
      const available =
        latest && newer(latest, installed)
          ? {
              version: latest,
              page: `https://github.com/${project}/releases/tag/v${latest}`,
            }
          : undefined;
      return { on: on(), checked, error, available };
    },
  };
}

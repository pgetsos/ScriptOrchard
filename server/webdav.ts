// The part of WebDAV that backups need, with a name and an app password.
import { createReadStream, statSync } from "node:fs";
import { connection } from "../shared/connection.ts";
import { fill } from "../shared/message.ts";
import type { Answer, Ask, Outbound } from "./outbound.ts";
import {
  elements,
  good,
  readXml,
  RemoteError,
  textOf,
  type Storage,
} from "./remote.ts";

const megabyte = 1024 * 1024;
export type WebDavSettings = {
  /** The folder for the copies. */
  url: string;
  user: string;
  password: string;
  allowPrivate: boolean;
};

function refusal({ status }: Answer) {
  // i18n
  return new RemoteError(
    status === 401
      ? "The storage refused the user name or password. Some services need an app password."
      : status === 403
        ? "The storage doesn’t let this account do that in this folder."
        : status === 404 || status === 409
          ? "There is no such folder at this address."
          : status === 405 || status === 501
            ? "This address is not a WebDAV folder."
            : status === 507
              ? "The storage is full."
              : status === 413
                ? "The storage doesn’t accept files of this size."
                : status >= 300 && status < 400
                  ? "The storage points to another address. Enter that one."
                  : fill(connection.storage, { status: String(status) }),
    status >= 500 && status !== 501 && status !== 507,
  );
}

export function webdav(
  settings: WebDavSettings,
  web: Pick<Outbound, "send">,
): Storage {
  const folder = new URL(settings.url);
  if (!folder.pathname.endsWith("/")) folder.pathname += "/";
  const at = (name: string) => new URL(encodeURIComponent(name), folder);
  const authorization =
    "Basic " +
    Buffer.from(`${settings.user}:${settings.password}`).toString("base64");
  const send = (
    method: string,
    url: URL,
    signal: AbortSignal,
    more: Partial<Ask> = {},
  ) =>
    web.send({
      url,
      method,
      allowPrivate: settings.allowPrivate,
      timeout: 60000,
      idle: 60000,
      most: 4 * megabyte,
      signal,
      ...more,
      headers: { Authorization: authorization, ...more.headers },
    });
  async function call(...args: Parameters<typeof send>) {
    const answer = await send(...args);
    if (!good(answer)) throw refusal(answer);
    return answer;
  }
  async function list(signal: AbortSignal) {
    const root = readXml(
      await call("PROPFIND", folder, signal, {
        headers: { Depth: "1", "Content-Type": "application/xml" },
        body: Buffer.from(
          '<?xml version="1.0" encoding="utf-8"?><propfind xmlns="DAV:"><prop><getcontentlength/><resourcetype/></prop></propfind>',
        ),
      }),
    );
    if (root?.localName !== "multistatus")
      throw new RemoteError("The list of files could not be read.");
    const found = new Map<string, number>();
    for (const item of elements(root, "response")) {
      if (elements(item, "collection").length) continue;
      const href = textOf(item, "href");
      try {
        const { pathname } = new URL(href, folder);
        found.set(
          decodeURIComponent(pathname.slice(pathname.lastIndexOf("/") + 1)),
          Number(textOf(item, "getcontentlength")),
        );
      } catch {
        // Not a name this program gave.
      }
    }
    return found;
  }
  return {
    list,
    async put(name, file, signal) {
      const { size } = statSync(file),
        partial = name + ".partial";
      // Making a folder that exists is refused, which is fine.
      await send("MKCOL", folder, signal);
      try {
        await call("PUT", at(partial), signal, {
          headers: {
            "Content-Length": String(size),
            "Content-Type": "application/octet-stream",
          },
          body: createReadStream(file),
          timeout: 120000 + size / 20,
          // Some servers check a large file before they answer.
          idle: 5 * 60000,
        });
        if ((await list(signal)).get(partial) !== size)
          throw new RemoteError(
            "The storage kept only a part of the file.",
            true,
          );
        await call("MOVE", at(partial), signal, {
          headers: { Destination: at(name).href, Overwrite: "F" },
          timeout: 10 * 60000,
          idle: 10 * 60000,
        });
      } catch (error) {
        await send("DELETE", at(partial), AbortSignal.timeout(15000)).catch(
          () => {},
        );
        throw error;
      }
    },
    async remove(name, signal) {
      await call("DELETE", at(name), signal);
    },
  };
}

// The part of the S3 interface that backups need, signed with Signature
// Version 4. Works with Amazon S3 and with services that follow it.
import { createHash, createHmac } from "node:crypto";
import { open } from "node:fs/promises";
import { connection } from "../shared/connection.ts";
import { fill } from "../shared/message.ts";
import { OutboundError, type Answer, type Outbound } from "./outbound.ts";
import {
  good,
  elements,
  readXml,
  RemoteError,
  textOf,
  type Storage,
} from "./remote.ts";

const megabyte = 1024 * 1024;
export type S3Settings = {
  endpoint: string;
  region: string;
  bucket: string;
  /** The bucket is part of the path, not of the host name. */
  pathStyle: boolean;
  /** Without slashes at the ends. */
  folder: string;
  keyId: string;
  secret: string;
  allowPrivate: boolean;
};

const sha256 = (data: string | Uint8Array) =>
  createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Uint8Array, text: string) =>
  createHmac("sha256", key).update(text).digest();
/** Percent-encodes everything but A–Z, a–z, 0–9, "-", ".", "_" and "~". */
const encode = (text: string) =>
  encodeURIComponent(text).replace(
    /[!'()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );
const encodePath = (path: string) => path.split("/").map(encode).join("/");
const encodeQuery = (query: Record<string, string>) =>
  Object.entries(query)
    .map(([name, value]) => `${encode(name)}=${encode(value)}`)
    .sort()
    .join("&");

/** Adds the headers that prove who sent a request. */
export function sign(
  request: {
    method: string;
    host: string;
    path: string;
    query?: Record<string, string>;
    headers?: Record<string, string>;
    /** SHA-256 of the body. */
    hash: string;
  },
  { region, keyId, secret }: Pick<S3Settings, "region" | "keyId" | "secret">,
  now = new Date(),
) {
  const time = now.toISOString().replace(/[-:]|\.\d+/g, ""),
    date = time.slice(0, 8);
  const headers: Record<string, string> = {
    host: request.host,
    "x-amz-content-sha256": request.hash,
    "x-amz-date": time,
  };
  for (const [name, value] of Object.entries(request.headers ?? {}))
    headers[name.toLowerCase()] = value.trim();
  const names = Object.keys(headers).sort(),
    signed = names.join(";");
  const canonical = [
    request.method,
    encodePath(request.path),
    encodeQuery(request.query ?? {}),
    ...names.map((name) => `${name}:${headers[name]}`),
    "",
    signed,
    request.hash,
  ].join("\n");
  const scope = `${date}/${region}/s3/aws4_request`;
  const key = [date, region, "s3", "aws4_request"].reduce<string | Uint8Array>(
    hmac,
    "AWS4" + secret,
  );
  const signature = hmac(
    key,
    ["AWS4-HMAC-SHA256", time, scope, sha256(canonical)].join("\n"),
  ).toString("hex");
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${keyId}/${scope},SignedHeaders=${signed},Signature=${signature}`;
  return headers;
}

/** The refusals an owner can do something about. */
// i18n
const reasons: Record<string, string> = {
  AccessDenied:
    "The storage refused access. The key needs permission to write, list and delete in this bucket.",
  InvalidAccessKeyId: "The storage doesn’t know this access key.",
  SignatureDoesNotMatch:
    "The storage refused the secret key. Enter it again, and check the region.",
  NoSuchBucket: "There is no bucket with this name at this address.",
  RequestTimeTooSkewed:
    "The clock of this server is wrong, so the storage refused the request.",
  AuthorizationHeaderMalformed:
    "The bucket is in another region. Check the region.",
  PermanentRedirect:
    "The bucket is at another address. Check the region and the address.",
  QuotaExceeded: "The storage is full.",
  EntityTooLarge: "The storage doesn’t accept files of this size.",
};
function refusal(answer: Answer) {
  const root = readXml(answer);
  const found = root ? textOf(root, "Code") : "";
  // Other parts of the answer can repeat what was sent, so they stay out.
  const code = /^[A-Za-z0-9]{1,60}$/.test(found) ? found : "";
  const { status } = answer;
  return new RemoteError(
    reasons[code] ??
      (status === 401 || status === 403
        ? reasons.AccessDenied
        : status === 404
          ? reasons.NoSuchBucket
          : status >= 300 && status < 400
            ? reasons.PermanentRedirect
            : code
              ? fill(connection.storageCode, { status: String(status), code })
              : fill(connection.storage, { status: String(status) })),
    status >= 500 || status === 429 || status === 408,
  );
}

export function s3(
  settings: S3Settings,
  web: Pick<Outbound, "send">,
  { part = 16 * megabyte, pause = 2000 } = {},
): Storage {
  const base = new URL(settings.endpoint);
  if (!settings.pathStyle)
    base.hostname = `${settings.bucket}.${base.hostname}`;
  const root =
    base.pathname.replace(/\/+$/, "") +
    (settings.pathStyle ? "/" + settings.bucket : "");
  const folder = settings.folder ? settings.folder + "/" : "";

  async function once(
    method: string,
    key: string,
    signal: AbortSignal,
    query: Record<string, string> = {},
    body: Uint8Array = Buffer.alloc(0),
  ) {
    const path = `${root}/${key}`;
    const url = new URL(base.origin + encodePath(path));
    url.search = encodeQuery(query);
    const headers = sign(
      { method, host: url.host, path, query, hash: sha256(body) },
      settings,
    );
    return web.send({
      url,
      method,
      headers,
      body: method === "GET" || method === "HEAD" ? undefined : body,
      allowPrivate: settings.allowPrivate,
      // Slow lines are common, dead ones end by the time without traffic.
      timeout: 60000 + body.length / 20,
      idle: 60000,
      most: 4 * megabyte,
      signal,
    });
  }
  /** Tries again after a lost connection or a fault on the other side. */
  async function call(...args: Parameters<typeof once>) {
    for (let attempt = 1; ; attempt++) {
      const [, , signal] = args;
      try {
        const answer = await once(...args);
        if (good(answer)) return answer;
        const error = refusal(answer);
        if (!error.again || attempt === 3) throw error;
      } catch (error) {
        signal.throwIfAborted();
        // Without a cause, the address was refused here and always will be.
        const final =
          error instanceof RemoteError
            ? !error.again
            : error instanceof OutboundError && !error.cause;
        if (attempt === 3 || final) throw error;
      }
      await new Promise((done) => setTimeout(done, pause * attempt));
      signal.throwIfAborted();
    }
  }

  async function put(name: string, file: string, signal: AbortSignal) {
    const key = folder + name;
    const handle = await open(file, "r");
    try {
      const { size } = await handle.stat();
      // The service takes 10,000 parts at most.
      const length = Math.max(part, Math.ceil(size / 9000));
      const read = async (at: number) => {
        const bytes = Buffer.allocUnsafe(Math.min(length, size - at));
        let filled = 0;
        while (filled < bytes.length) {
          const { bytesRead } = await handle.read(
            bytes,
            filled,
            bytes.length - filled,
            at + filled,
          );
          if (!bytesRead) throw Error("The encrypted copy became shorter.");
          filled += bytesRead;
        }
        return bytes;
      };
      if (size <= length) await call("PUT", key, signal, {}, await read(0));
      else {
        const begun = readXml(await call("POST", key, signal, { uploads: "" }));
        const uploadId = begun ? textOf(begun, "UploadId") : "";
        if (!uploadId)
          throw new RemoteError("The storage didn’t start the upload.");
        try {
          const parts: string[] = [];
          for (let at = 0, number = 1; at < size; at += length, number++) {
            const { headers } = await call(
              "PUT",
              key,
              signal,
              { partNumber: String(number), uploadId },
              await read(at),
            );
            const tag = String(headers.etag ?? "");
            if (!/^"?[\w-]{1,200}"?$/.test(tag))
              throw new RemoteError("The storage didn’t confirm a part.");
            parts.push(
              `<Part><PartNumber>${number}</PartNumber><ETag>${tag.replaceAll('"', "&quot;")}</ETag></Part>`,
            );
          }
          const done = await call(
            "POST",
            key,
            signal,
            { uploadId },
            Buffer.from(
              `<CompleteMultipartUpload xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${parts.join("")}</CompleteMultipartUpload>`,
            ),
          );
          // This request can fail after it was answered with 200.
          if (readXml(done)?.localName !== "CompleteMultipartUploadResult")
            throw new RemoteError("The storage didn’t put the parts together.");
        } catch (error) {
          // Parts that nobody finishes would be stored and billed for ever.
          await once("DELETE", key, AbortSignal.timeout(15000), {
            uploadId,
          }).catch(() => {});
          throw error;
        }
      }
      const { headers } = await call("HEAD", key, signal);
      if (Number(headers["content-length"]) !== size)
        throw new RemoteError(
          "The storage kept only a part of the file.",
          true,
        );
    } finally {
      await handle.close();
    }
  }
  async function list(signal: AbortSignal) {
    const found = new Map<string, number>();
    let token = "";
    // Far more than anybody keeps, and an end for a service that never stops.
    for (let page = 0; page < 50; page++) {
      const root = readXml(
        await call("GET", "", signal, {
          "list-type": "2",
          prefix: folder,
          ...(token ? { "continuation-token": token } : {}),
        }),
      );
      if (root?.localName !== "ListBucketResult")
        throw new RemoteError("The list of files could not be read.");
      for (const item of elements(root, "Contents")) {
        const key = textOf(item, "Key");
        if (key.startsWith(folder) && !key.slice(folder.length).includes("/"))
          found.set(key.slice(folder.length), Number(textOf(item, "Size")));
      }
      token = textOf(root, "NextContinuationToken");
      if (textOf(root, "IsTruncated") !== "true" || !token) return found;
    }
    return found;
  }
  return {
    put,
    list,
    async remove(name, signal) {
      await call("DELETE", folder + name, signal);
    },
  };
}

// Requests to addresses the owner entered: webhooks, storage for backups and
// the check for updates. Such an address must not become a way into the
// network behind the server. So the name is resolved once, every address it
// stands for is checked, and the connection goes to exactly the one that was
// checked. Redirects are never followed.
import { lookup as systemLookup } from "node:dns/promises";
import { request as plainRequest, type IncomingMessage } from "node:http";
import { request as tlsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { Readable } from "node:stream";
import { isPrivate } from "./network.ts";
import { problem } from "../shared/message.ts";

/** A request that was not sent or got no answer, in words for the owner. */
export class OutboundError extends Error {}

/** Parses an address somebody typed. A query often is a secret. */
export function webAddress(value: unknown, { query = false } = {}) {
  const text = String(value ?? "").trim();
  const url = URL.canParse(text) ? new URL(text) : undefined;
  if (!url) throw Error("Enter a full http or https address.");
  if (!/^https?:$/.test(url.protocol) || url.username || url.password)
    throw Error("Use an http or https address without a user name.");
  if ((url.search && !query) || url.hash)
    throw Error("Remove the query or fragment from the address.");
  return url;
}
/** A secret saved for one address is never sent to another. */
export const moved = (before: string | undefined, next: string | undefined) =>
  !!before && !!next && new URL(before).origin !== new URL(next).origin;

// Not on the internet, and nobody's service either: this network, broadcast,
// multicast, documentation, benchmarks and reserved ranges. Cloud providers
// answer with the credentials of the machine on link-local addresses and on
// the three single ones.
const never = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["169.254.0.0", 16],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
  ["100.100.100.200", 32],
  ["168.63.129.16", 32],
] as const)
  never.addSubnet(net, bits);
for (const [net, bits] of [
  ["::", 128],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
  ["100::", 64],
  ["2001:db8::", 32],
  ["fd00:ec2::254", 128],
  // Tunnels, which carry an IPv4 address of their own.
  ["2001::", 32],
  ["2002::", 16],
  ["64:ff9b:1::", 48],
] as const)
  never.addSubnet(net, bits, "ipv6");

/** The eight parts of an IPv6 address. */
function parts(address: string) {
  // The URL parser writes every form of an address the same way.
  const text = new URL(`http://[${address}]/`).hostname.slice(1, -1);
  const [head, tail] = text
    .split("::")
    .map((x) => x.split(":").filter(Boolean));
  const gap = tail ? 8 - head.length - tail.length : 0;
  return [...head, ...Array(gap).fill("0"), ...(tail ?? [])].map((x) =>
    parseInt(x, 16),
  );
}
/** The IPv4 address inside a mapped, compatible or translated one. */
function inside(address: string) {
  const list = parts(address);
  const start = list.slice(0, 6).join(":");
  return ["0:0:0:0:0:65535", "0:0:0:0:0:0", "100:65435:0:0:0:0"].includes(
    start,
  ) &&
    (list[6] || list[7] > 1)
    ? [list[6] >> 8, list[6] & 255, list[7] >> 8, list[7] & 255].join(".")
    : undefined;
}
/** Where an address leads. */
export function reach(address: string): "public" | "private" | "never" {
  const plain = address.split("%")[0],
    family = isIP(plain);
  if (!family) return "never";
  if (family === 6) {
    const v4 = inside(plain);
    if (v4) return reach(v4);
  }
  if (never.check(plain, family === 6 ? "ipv6" : "ipv4")) return "never";
  return isPrivate(plain) ? "private" : "public";
}

type Address = { address: string; family: number };
export type Lookup = (
  name: string,
  options: { all: true },
) => Promise<Address[]>;
export type Ask = {
  url: URL;
  method?: string;
  headers?: Record<string, string>;
  /** A stream needs its size in Content-Length. */
  body?: Uint8Array | AsyncIterable<Uint8Array>;
  /** The owner allows private addresses, and plain HTTP to them. */
  allowPrivate?: boolean;
  /** Milliseconds for the whole request. */
  timeout?: number;
  /** Milliseconds without any traffic. */
  idle?: number;
  /** Bytes of the answer that are read. */
  most?: number;
  signal?: AbortSignal;
  /** Takes a successful answer as it arrives, instead of `body`. */
  receive?: (answer: IncomingMessage) => Promise<unknown>;
};
export type Answer = {
  status: number;
  headers: IncomingMessage["headers"];
  body: Buffer;
};

const within = <T>(work: Promise<T>, ms: number, late: Error) => {
  let timer: NodeJS.Timeout;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(late), ms);
    }),
  ]).finally(() => clearTimeout(timer));
};
// i18n
const reasons: Record<string, string> = {
  ECONNREFUSED: "Nothing answers at {host}. Check the address and port.",
  ENOTFOUND: "The name {host} is not known. Check the address.",
  EAI_AGAIN: "The name {host} could not be looked up. Try again later.",
  ECONNRESET: "{host} ended the connection too early.",
  EPIPE: "{host} ended the connection too early.",
  EHOSTUNREACH: "{host} can’t be reached from this server.",
  ENETUNREACH: "{host} can’t be reached from this server.",
  ETIMEDOUT: "{host} did not answer in time.",
  CERT_HAS_EXPIRED: "The certificate of {host} has expired.",
  DEPTH_ZERO_SELF_SIGNED_CERT:
    "The certificate of {host} is not signed by a known authority.",
  SELF_SIGNED_CERT_IN_CHAIN:
    "The certificate of {host} is not signed by a known authority.",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE:
    "The certificate of {host} is not signed by a known authority.",
  ERR_TLS_CERT_ALTNAME_INVALID:
    "The certificate belongs to another name than {host}.",
};
function explain(error: unknown, host: string) {
  if (error instanceof OutboundError) return error;
  const { code, name } = error as NodeJS.ErrnoException;
  const reason = reasons[name === "TimeoutError" ? "ETIMEDOUT" : (code ?? "")];
  const why = reason
    ? problem(reason, { host }, OutboundError)
    : code
      ? problem(
          "The connection to {host} failed. ({code})",
          { host, code },
          OutboundError,
        )
      : problem("The connection to {host} failed.", { host }, OutboundError);
  why.cause = error;
  return why;
}

export type Outbound = ReturnType<typeof outbound>;
export function outbound(
  lookup: Lookup = (name) => systemLookup(name, { all: true }),
) {
  /** Resolves a name and returns the address to connect to, or refuses. */
  async function check(url: URL, allowPrivate = false): Promise<Address> {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (!/^https?:$/.test(url.protocol) || !host)
      throw new OutboundError("Use an http or https address.");
    const literal = isIP(host);
    const found = literal
      ? [{ address: host, family: literal }]
      : await within(
          lookup(host, { all: true }),
          10000,
          problem(
            "The name {host} could not be looked up in time.",
            { host },
            OutboundError,
          ),
        ).catch((error) => {
          throw explain(error, host);
        });
    if (!found.length) throw explain({ code: "ENOTFOUND" }, host);
    // One harmless address among several must not vouch for the others.
    const kinds = found.map(({ address }) => reach(address));
    if (kinds.includes("never"))
      throw problem(
        "{host} leads to an address that is never used for such a service.",
        { host },
        OutboundError,
      );
    if (kinds.includes("private") && !allowPrivate)
      throw problem(
        "{host} is on a private network. Allow private addresses if this service is yours.",
        { host },
        OutboundError,
      );
    if (url.protocol === "http:" && kinds.includes("public"))
      throw new OutboundError(
        "Use an https address. Plain http is only possible on a private network.",
      );
    return found[0];
  }
  async function send(ask: Ask): Promise<Answer> {
    const { url, body, most = 64 * 1024, idle = 20000 } = ask;
    const host = url.hostname;
    const { address, family } = await check(url, ask.allowPrivate);
    const time = AbortSignal.timeout(
      Math.min(Math.ceil(ask.timeout ?? 20000), 2 ** 31 - 1),
    );
    const signal = ask.signal ? AbortSignal.any([time, ask.signal]) : time;
    const stream =
      body && !(body instanceof Uint8Array)
        ? Readable.from(body, { objectMode: false })
        : undefined;
    try {
      return await new Promise<Answer>((resolve, reject) => {
        const secure = url.protocol === "https:";
        const req = (secure ? tlsRequest : plainRequest)(url, {
          method: ask.method ?? "GET",
          headers: {
            "User-Agent": "Script-Orchard",
            "Accept-Encoding": "identity",
            ...(body instanceof Uint8Array
              ? { "Content-Length": String(body.length) }
              : {}),
            ...ask.headers,
          },
          signal,
          // A connection of its own, without a proxy from the environment.
          agent: false,
          // The address that was checked, whatever the name says by now.
          lookup: (_name, options, done) =>
            options.all
              ? done(null, [{ address, family }])
              : done(null, address, family),
        });
        const size = Number(ask.headers?.["Content-Length"]);
        let answered = false,
          sent = 0;
        stream?.on("data", (data) => (sent += data.length));
        req.setTimeout(idle, () =>
          req.destroy(Object.assign(Error(), { code: "ETIMEDOUT" })),
        );
        req.on("error", (error) => {
          // A server may refuse a file before all of it was sent.
          if (!answered) reject(error);
        });
        req.on("response", async (res) => {
          answered = true;
          try {
            const status = res.statusCode ?? 0,
              { headers } = res;
            // Whoever says yes before the end cannot have the whole file.
            if (stream && sent < size && status >= 200 && status < 300)
              throw problem(
                "{host} did not take the whole file.",
                { host },
                OutboundError,
              );
            if (ask.receive && status >= 200 && status < 300) {
              await ask.receive(res);
              if (!res.complete)
                throw Object.assign(Error(), { code: "ECONNRESET" });
              return resolve({ status, headers, body: Buffer.alloc(0) });
            }
            const chunks: Buffer[] = [];
            let read = 0;
            for await (const chunk of res) {
              chunks.push(chunk);
              read += chunk.length;
              // Nobody needs more, and it might never end.
              if (read >= most) break;
            }
            if (read < most && !res.complete)
              throw Object.assign(Error(), { code: "ECONNRESET" });
            resolve({
              status,
              headers,
              body: Buffer.concat(chunks).subarray(0, most),
            });
          } catch (error) {
            reject(error);
          } finally {
            req.destroy();
          }
        });
        if (stream) {
          stream.on("error", (error) => {
            req.destroy();
            if (!answered) reject(error);
          });
          stream.pipe(req);
        } else req.end(body as Uint8Array | undefined);
      });
    } catch (error) {
      if (ask.signal?.aborted) throw error;
      // The end of the time looks like a lost connection while reading.
      throw explain(time.aborted ? time.reason : error, host);
    } finally {
      stream?.destroy();
    }
  }
  return { check, send };
}

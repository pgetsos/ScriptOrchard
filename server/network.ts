// Where a request comes from, and the address it was sent to.
import { BlockList, isIP } from "node:net";
import type { Request, RequestHandler, Response } from "express";
import { log } from "./log.ts";

const loopback = new BlockList(),
  home = new BlockList();
loopback.addSubnet("127.0.0.0", 8);
loopback.addAddress("::1", "ipv6");
for (const [net, bits] of [
  ["10.0.0.0", 8],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["169.254.0.0", 16],
  // Shared addresses, which Tailscale and some providers hand out.
  ["100.64.0.0", 10],
] as const)
  home.addSubnet(net, bits);
home.addSubnet("fc00::", 7, "ipv6");
home.addSubnet("fe80::", 10, "ipv6");
const within = (list: BlockList, address = "") => {
  const plain = address.replace(/^::ffff:(?=\d+\.)/i, "");
  const family = isIP(plain);
  return !!family && list.check(plain, family === 6 ? "ipv6" : "ipv4");
};
export const isLoopback = (address?: string) => within(loopback, address);
/** This computer or the network around it. */
export const isPrivate = (address?: string) =>
  isLoopback(address) || within(home, address);

/** Reached over HTTPS, as far as the server or its proxy can tell. */
export const isHttps = (req: Request) =>
  req.secure || /^https\b/i.test(req.get("x-forwarded-proto") || "");

const relayed = ["for", "host", "proto"]
  .map((x) => "x-forwarded-" + x)
  .concat("x-real-ip", "forwarded", "via");
/** Asked for on the computer the server runs on, and not through a proxy. */
export const fromHere = (req: Request, res: Response) =>
  isLoopback(req.ip) &&
  (req.app.get("trust proxy") !== false || !res.locals.relayed);

/** The host name of a Host header, without its port. */
export const hostName = (host = "") =>
  (
    /^\[([\da-f:.]+)\](?::\d+)?$/i.exec(host)?.[1] ??
    /^([^:]+)(?::\d+)?$/.exec(host)?.[1] ??
    ""
  )
    .toLowerCase()
    .replace(/\.$/, "");
export const isLocalName = (name: string) =>
  name === "localhost" || name.endsWith(".localhost") || isLoopback(name);
/** Names and addresses that no outside website can have. */
const isNearby = (name: string) =>
  isLocalName(name) || isPrivate(name) || /^[\w-]+$/.test(name);

/** Reads ALLOWED_HOSTS and PUBLIC_URL. Undefined when neither is set. */
export function allowedHosts(list = "", publicUrl = "") {
  const names = list
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((entry) => {
      const name = isIP(entry) ? entry.toLowerCase() : hostName(entry);
      if (
        !isIP(name) &&
        !/^(\*|(\*\.)?[a-z0-9_-]+(\.[a-z0-9_-]+)*)$/.test(name)
      )
        throw Error(
          // not translated: for the terminal
          "List host names in ALLOWED_HOSTS, such as write.example.com",
        );
      return name;
    });
  if (publicUrl) {
    const url = URL.canParse(publicUrl) ? new URL(publicUrl) : undefined;
    if (!url || !/^https?:$/.test(url.protocol))
      // not translated: for the terminal
      throw Error("Set PUBLIC_URL to a full http or https address");
    names.push(hostName(url.host));
  }
  return names.length ? names : undefined;
}

/**
 * Refuses requests sent to an address the owner did not name. Without a list
 * nothing is refused, but the log says once which name was used. This computer,
 * private addresses and names without a dot always work, so a mistake in the
 * list can be corrected and a proxy may use the name of a container.
 */
export function checkHost(names: string[] | undefined): RequestHandler {
  const seen = new Set<string>();
  const listed = (name: string) =>
    names?.some(
      (x) =>
        x === "*" || x === name || (x[1] === "." && name.endsWith(x.slice(1))),
    );
  return (req, res, next) => {
    const name = hostName(req.get("host"));
    if (isNearby(name) || listed(name)) return next();
    if (seen.size < 20 && !seen.has(name)) {
      seen.add(name);
      log(
        names ? "warn" : "info",
        names
          ? "Refused a host name. Add it to ALLOWED_HOSTS if it is yours."
          : "Reached under a host name. Set PUBLIC_URL or ALLOWED_HOSTS to accept only names you list.",
        { host: name.slice(0, 100) },
      );
    }
    if (!names) return next();
    // i18n
    const error =
      "This server does not answer to this address. Its owner can add it to ALLOWED_HOSTS.";
    if (req.path.startsWith("/api/")) res.status(403).json({ error });
    else res.status(403).type("text/plain").send(error);
  };
}

/**
 * Notices a reverse proxy that TRUST_PROXY does not name. All writers then
 * share one address in the log and one limit for sign-in attempts.
 */
export function watchProxy() {
  let address = "";
  return {
    /** Address of the unnamed proxy, or empty. */
    address: () => address,
    handler: ((req, res, next) => {
      const from = req.socket.remoteAddress;
      res.locals.relayed = relayed.some((name) => name in req.headers);
      if (
        !address &&
        req.headers["x-forwarded-for"] &&
        req.app.get("trust proxy") === false &&
        // Anyone can send the header. A proxy of the owner's is nearby.
        isPrivate(from)
      ) {
        address = from!.replace(/^::ffff:/i, "");
        log(
          "warn",
          "Requests come through a proxy but TRUST_PROXY is not set. Everyone shares one sign-in limit.",
          { proxy: address },
        );
      }
      // Nobody vouches for these, and each rate limiter would complain.
      if (req.app.get("trust proxy") === false) {
        delete req.headers["x-forwarded-for"];
        delete req.headers.forwarded;
      }
      next();
    }) satisfies RequestHandler,
  };
}

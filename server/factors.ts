import {
  randomBytes,
  createHash,
  createHmac,
  timingSafeEqual,
} from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type express from "express";
import qr from "qrcode";
import { rateLimit } from "express-rate-limit";
import { json } from "./body.ts";
import { audit } from "./migrate.ts";
import { log } from "./log.ts";
import { sealer } from "./seal.ts";
const purpose = "authenticator";
/**
 * Seals authenticator secrets with a workspace key. Earlier releases stored
 * them as plain bytes. What another key sealed stays as it is, unless `from`
 * opens it.
 */
export function resealFactors(db: DatabaseSync, from: string, to: string) {
  const old = sealer(from, purpose),
    next = sealer(to, purpose);
  const update = db.prepare("UPDATE factors SET secret=? WHERE name=?");
  for (const { name, secret } of db
    .prepare("SELECT name,secret FROM factors")
    .all()) {
    const bind = String(name);
    if (typeof secret === "string" && next.open(secret, bind)) continue;
    const plain =
      typeof secret === "string"
        ? old.open(secret, bind)
        : (secret as Uint8Array | null);
    if (plain) update.run(next.seal(plain, bind), name);
  }
}
const hash = (v: string) => createHash("sha256").update(v).digest("hex");
export function totp(secret: Uint8Array, n: number) {
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(n));
  const mac = createHmac("sha1", secret).update(step).digest();
  return String(
    (mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1000000,
  ).padStart(6, "0");
}
function counter(secret: Uint8Array, code: string, last: number) {
  if (!/^\d{6}$/.test(code)) return -1;
  const n = Math.floor(Date.now() / 30000);
  return (
    [n, n - 1, n + 1].find(
      (i) =>
        i > last &&
        timingSafeEqual(Buffer.from(totp(secret, i)), Buffer.from(code)),
    ) ?? -1
  );
}
function base32(secret: Buffer) {
  const bits = [...secret].map((x) => x.toString(2).padStart(8, "0")).join("");
  return bits
    .match(/.{5}/g)!
    .map((x) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[parseInt(x, 2)])
    .join("");
}
export function factors(db: DatabaseSync, workspaceKey: string) {
  const box = sealer(workspaceKey, purpose);
  /**
   * Undefined after a restore with another WRITER_PASSWORD. See keys.ts. Null
   * when the second step is a passkey, and there never was an authenticator.
   */
  const secretOf = (f: Record<string, unknown>) =>
    typeof f.secret === "string"
      ? box.open(f.secret, String(f.name))
      : (f.secret as Uint8Array);
  // A desktop user who entered the last recovery code can still replace a
  // lost authenticator during this session. Never carry this across restarts.
  let recoveredSession: string | undefined;
  const recovered = (token: string) => !!token && token === recoveredSession;
  const pending = new Map<string, { secret: Buffer; expiry: number }>();
  const row = (name: string) =>
    db.prepare("SELECT * FROM factors WHERE name=?").get(name);
  const lock = (name: string) =>
    db.prepare("SELECT failures,until FROM lockouts WHERE name=?").get(name);
  const unlock = (name: string) =>
    db.prepare("DELETE FROM lockouts WHERE name=?").run(name);
  /** Minutes until the account accepts authenticator codes again, or 0. */
  const locked = (name: string) =>
    Math.max(
      0,
      Math.ceil((Number(lock(name)?.until || 0) - Date.now()) / 60000),
    );
  /**
   * Checks a code sent after the correct password. Every fifth wrong code in a
   * row locks authenticator codes, for 15 minutes at first and twice as long
   * each time up to a day. Recovery codes are too long to guess, so they work
   * throughout and let the writer back in.
   */
  function verify(name: string, code: string, onRecovery?: () => void) {
    const f = row(name);
    if (!f || !code) return false;
    const codes: string[] = JSON.parse(String(f.codes));
    if (codes.includes(hash(code))) {
      db.prepare("UPDATE factors SET codes=? WHERE name=?").run(
        JSON.stringify(codes.filter((c) => c !== hash(code))),
        name,
      );
      unlock(name);
      onRecovery?.();
      return true;
    }
    const secret = secretOf(f);
    if (!secret || locked(name)) return false;
    const next = counter(secret, code, Number(f.counter));
    if (next >= 0) {
      db.prepare("UPDATE factors SET counter=? WHERE name=?").run(next, name);
      unlock(name);
      return true;
    }
    const failures = Number(lock(name)?.failures || 0) + 1;
    const minutes =
      failures % 5 ? 0 : Math.min(1440, 15 * 2 ** (failures / 5 - 1));
    db.prepare("INSERT OR REPLACE INTO lockouts VALUES(?,?,?)").run(
      name,
      failures,
      minutes ? Date.now() + minutes * 60000 : 0,
    );
    if (minutes) {
      audit(
        db,
        "*",
        name,
        "Two-step codes locked",
        failures + " wrong codes · " + minutes + " minutes",
      );
      log("warn", "Two-step codes locked", { user: name, failures, minutes });
    }
    return false;
  }
  /** What to tell someone whose code was refused. */
  const refusal = (name: string) => {
    const f = row(name);
    if (f?.secret === null)
      return {
        status: 403,
        error:
          "Use your passkey, or a recovery code in place of an authenticator code.",
      };
    if (f && !secretOf(f))
      return {
        status: 403,
        error:
          "The server can no longer check this authenticator. Use a recovery code, then set up two-step sign-in again.",
      };
    const minutes = locked(name);
    return minutes
      ? {
          status: 429,
          error:
            "Too many wrong codes. Use a recovery code, or try your authenticator again in " +
            minutes +
            (minutes === 1 ? " minute." : " minutes."),
        }
      : {
          status: 403,
          error: "Use a fresh authenticator or recovery code.",
        };
  };
  function routes(
    app: express.Express,
    check: (user: string, password: string) => Promise<boolean>,
    /** Whether this answer comes from a passkey of the account. */
    passkey: (user: string, answer: unknown) => Promise<boolean>,
  ) {
    const newCodes = () =>
      Array.from({ length: 8 }, () => randomBytes(8).toString("hex"));
    app.get("/api/factor", (_, r) =>
      r.json({
        enabled: !!row(r.locals.user.name),
        ...(row(r.locals.user.name)?.secret === null ? { passkeys: true } : {}),
        ...(recovered(r.locals.session) ? { recovered: true } : {}),
      }),
    );
    app.post(
      "/api/factor",
      rateLimit({ limit: 10, windowMs: 60000 }),
      json("4kb"),
      async (req, res) => {
        const name = res.locals.user.name,
          token = res.locals.session,
          input = req.body,
          code = String(input.code || "").trim();
        const right = await check(name, String(input.password || "")),
          device =
            right && !!input.passkey && (await passkey(name, input.passkey));
        if (
          !right ||
          !db.prepare("SELECT 1 FROM sessions WHERE token=?").get(token)
        )
          return res.status(403).json({ error: "Check your password." });
        if (!row(name) && input.action === "setup") {
          const secret = randomBytes(20);
          pending.set(name, { secret, expiry: Date.now() + 600000 });
          const key = base32(secret);
          return res.json({
            key,
            image: await qr.toDataURL(
              "otpauth://totp/Script%20Orchard:" +
                encodeURIComponent(name) +
                "?secret=" +
                key +
                "&issuer=Script%20Orchard",
            ),
          });
        }
        let codes: string[] = [];
        if (row(name) && input.action === "disable") {
          if (!recovered(token) && !device && !verify(name, code)) {
            const { status, error } = refusal(name);
            return res.status(status).json({ error });
          }
          if (recovered(token)) recoveredSession = undefined;
          db.prepare("DELETE FROM factors WHERE name=?").run(name);
        } else if (!row(name) && input.action === "passkeys") {
          if (!device)
            return res
              .status(403)
              .json({ error: "Your passkey was not confirmed. Try again." });
          codes = newCodes();
          db.prepare("INSERT INTO factors VALUES(?,NULL,0,?)").run(
            name,
            JSON.stringify(codes.map(hash)),
          );
        } else {
          const item = pending.get(name);
          if (
            row(name) ||
            input.action !== "confirm" ||
            !item ||
            item.expiry < Date.now()
          )
            return res
              .status(400)
              .json({ error: "Check the code or restart setup." });
          const n = counter(item.secret, code, -1);
          if (n < 0)
            return res
              .status(400)
              .json({ error: "Check the code and your clock." });
          codes = newCodes();
          db.prepare("INSERT INTO factors VALUES(?,?,?,?)").run(
            name,
            box.seal(item.secret, name),
            n,
            JSON.stringify(codes.map(hash)),
          );
        }
        pending.delete(name);
        db.prepare("DELETE FROM sessions WHERE name=? AND token<>?").run(
          name,
          token,
        );
        audit(
          db,
          "*",
          name,
          "Two-step sign-in",
          codes.length ? "Enabled" : "Disabled",
        );
        res.json({ enabled: !!codes.length, codes });
      },
    );
  }
  return {
    verify,
    recoveryLogin(token: string) {
      recoveredSession = token;
    },
    refusal,
    unlock,
    row,
    routes,
    remove(name: string) {
      pending.delete(name);
      unlock(name);
      db.prepare("DELETE FROM factors WHERE name=?").run(name);
    },
  };
}

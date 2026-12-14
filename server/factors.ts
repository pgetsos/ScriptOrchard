import {
  randomBytes,
  createHash,
  createHmac,
  timingSafeEqual,
} from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import express from "express";
import qr from "qrcode";
import { rateLimit } from "express-rate-limit";
import { audit } from "./migrate.ts";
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
export function factors(db: DatabaseSync) {
  const pending = new Map<string, { secret: Buffer; expiry: number }>();
  const row = (name: string) =>
    db.prepare("SELECT * FROM factors WHERE name=?").get(name);
  function verify(name: string, code: string) {
    const f = row(name);
    if (!f) return false;
    const next = counter(f.secret as Uint8Array, code, Number(f.counter));
    if (next >= 0) {
      db.prepare("UPDATE factors SET counter=? WHERE name=?").run(next, name);
      return true;
    }
    const codes: string[] = JSON.parse(String(f.codes));
    if (!codes.includes(hash(code))) return false;
    db.prepare("UPDATE factors SET codes=? WHERE name=?").run(
      JSON.stringify(codes.filter((c) => c !== hash(code))),
      name,
    );
    return true;
  }
  function routes(
    app: express.Express,
    check: (user: string, password: string) => Promise<boolean>,
  ) {
    app.get("/api/factor", (_, r) =>
      r.json({ enabled: !!row(r.locals.user.name) }),
    );
    app.post(
      "/api/factor",
      rateLimit({ limit: 10, windowMs: 60000 }),
      express.json({ limit: "4kb" }),
      async (req, res) => {
        const name = res.locals.user.name,
          token = res.locals.session,
          code = String(req.body.code || "").trim();
        if (
          !(await check(name, String(req.body.password || ""))) ||
          !db.prepare("SELECT 1 FROM sessions WHERE token=?").get(token)
        )
          return res.status(403).json({ error: "Check your password." });
        if (!row(name) && req.body.action === "setup") {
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
        if (row(name) && req.body.action === "disable" && verify(name, code)) {
          db.prepare("DELETE FROM factors WHERE name=?").run(name);
        } else {
          const item = pending.get(name);
          if (
            row(name) ||
            req.body.action !== "confirm" ||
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
          codes = Array.from({ length: 8 }, () =>
            randomBytes(8).toString("hex"),
          );
          db.prepare("INSERT INTO factors VALUES(?,?,?,?)").run(
            name,
            item.secret,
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
    row,
    routes,
    remove(name: string) {
      pending.delete(name);
      db.prepare("DELETE FROM factors WHERE name=?").run(name);
    },
  };
}

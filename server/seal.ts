import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";

/**
 * Encrypts short values for one purpose, so a copied database does not reveal
 * them. `bind` ties a value to its place: it only opens with the same text.
 */
export function sealer(secret: string, purpose: string) {
  const key = Buffer.from(
    hkdfSync("sha256", secret, "script-orchard", purpose, 32),
  );
  return {
    seal(value: string | Uint8Array, bind = "") {
      const iv = randomBytes(12),
        cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(
          Buffer.from(bind),
        );
      const body = Buffer.concat([cipher.update(value), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
    },
    /** Undefined when the value was sealed with another key or changed. */
    open(value: string, bind = "") {
      try {
        const data = Buffer.from(value, "base64"),
          decipher = createDecipheriv(
            "aes-256-gcm",
            key,
            data.subarray(0, 12),
            { authTagLength: 16 },
          )
            .setAAD(Buffer.from(bind))
            .setAuthTag(data.subarray(12, 28));
        return Buffer.concat([
          decipher.update(data.subarray(28)),
          decipher.final(),
        ]);
      } catch {
        return undefined;
      }
    },
  };
}

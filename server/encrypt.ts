// Encrypts a copy of the database before it leaves the server. restore.mjs
// describes the format and opens it again.
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { open } from "node:fs/promises";
import {
  checkOf,
  headerSize,
  keys,
  magic,
  nonce,
  pieces,
  tagSize,
} from "./restore.mjs";

const megabyte = 1024 * 1024;

/** Writes `source` encrypted to `target` and returns the size of that. */
export async function encrypt(
  source: string,
  target: string,
  passphrase: string,
  {
    cost = 17,
    piece = megabyte,
    signal = undefined as AbortSignal | undefined,
  } = {},
) {
  const input = await open(source, "r");
  try {
    const { size } = await input.stat();
    const salt = randomBytes(16),
      start = randomBytes(7),
      block = 8,
      lanes = 1;
    const key = await keys(passphrase, { cost, block, lanes, salt });
    const header = Buffer.alloc(headerSize);
    header.write(magic, "latin1");
    header.set([cost, block, lanes], 8);
    header.writeUInt32BE(piece, 12);
    salt.copy(header, 16);
    start.copy(header, 32);
    header.writeBigUInt64BE(BigInt(size), 40);
    checkOf(key.check).copy(header, 48);
    createHash("sha256")
      .update(header.subarray(0, 64))
      .digest()
      .copy(header, 64);
    const output = await open(target, "wx", 0o600);
    try {
      await output.appendFile(header);
      const count = pieces(size, piece);
      for (let i = 0; i < count; i++) {
        signal?.throwIfAborted();
        const last = i === count - 1;
        const plain = Buffer.allocUnsafe(last ? size - i * piece : piece);
        let filled = 0;
        while (filled < plain.length) {
          const { bytesRead } = await input.read(
            plain,
            filled,
            plain.length - filled,
          );
          if (!bytesRead) throw Error("The copy became shorter while reading.");
          filled += bytesRead;
        }
        const cipher = createCipheriv(
          "aes-256-gcm",
          key.content,
          nonce(start, i, last),
          { authTagLength: tagSize },
        ).setAAD(header);
        await output.appendFile(
          Buffer.concat([
            cipher.update(plain),
            cipher.final(),
            cipher.getAuthTag(),
          ]),
        );
      }
      await output.sync();
      return (await output.stat()).size;
    } finally {
      await output.close();
    }
  } finally {
    await input.close();
  }
}

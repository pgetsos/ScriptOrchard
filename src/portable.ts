const magic = new TextEncoder().encode("OrchardLock1");
async function key(phrase: string, salt: Uint8Array<ArrayBuffer>) {
  if (!globalThis.crypto?.subtle)
    throw Error("Use Desktop, localhost or HTTPS for encryption.");
  if (!phrase) throw Error("Enter the backup passphrase.");
  const secret = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(phrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" },
    secret,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
export function locked(bytes: Uint8Array) {
  return magic.every((v, i) => bytes[i] === v);
}
export async function seal(data: ArrayBuffer, phrase: string) {
  if (phrase.length < 12) throw Error("Use at least 12 characters.");
  const salt = crypto.getRandomValues(new Uint8Array(16)),
    iv = crypto.getRandomValues(new Uint8Array(12));
  const payload = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await key(phrase, salt),
    data,
  );
  return new Blob([magic, salt, iv, payload], {
    type: "application/octet-stream",
  });
}
export async function unlock(data: ArrayBuffer, phrase: string) {
  const header = magic.length;
  const salt = new Uint8Array(data.slice(header, header + 16));
  const iv = new Uint8Array(data.slice(header + 16, header + 28));
  const secret = await key(phrase, salt);
  try {
    return await crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      secret,
      data.slice(header + 28),
    );
  } catch {
    throw Error("Incorrect passphrase or damaged backup.");
  }
}
export function saveFile(blob: Blob, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

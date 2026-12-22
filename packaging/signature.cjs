// Checks who made an update. Shared by the Bridge and Desktop, so it is
// CommonJS and uses only Node.js itself.
const { createHash, createPublicKey, verify } = require("node:crypto");
const { existsSync, readFileSync } = require("node:fs");

const manifestName = "UPDATE-MANIFEST.json";
const signatureName = manifestName + ".sig";
const manifestLimit = 256 * 1024;
const products = ["bridge", "desktop"];

/**
 * The keys an installation trusts: null if this build has none, so updates
 * are not signed. Two keys allow changing from one to the next. A file that
 * cannot be read refuses every update instead of turning the check off.
 */
function updateKeys(file) {
  if (!existsSync(file)) return null;
  const blocks =
    readFileSync(file, "utf8").match(
      /-----BEGIN PUBLIC KEY-----[^-]*-----END PUBLIC KEY-----/g,
    ) || [];
  try {
    if (blocks.length < 1 || blocks.length > 2) throw Error();
    return blocks.map((pem) => {
      const key = createPublicKey(pem);
      if (key.asymmetricKeyType !== "ed25519") throw Error();
      return key;
    });
  } catch {
    throw Error("The update key is damaged. Reinstall Script Orchard.");
  }
}
/**
 * Returns the signed size and SHA-256 of each file by name. Fails unless a
 * trusted key signed these exact bytes for this product and version.
 */
function signedFiles({ keys, product, version, manifest, signature }) {
  const text = signature.toString("latin1").trim();
  if (
    manifest.length > manifestLimit ||
    !/^[A-Za-z0-9+/]{86}==$/.test(text) ||
    !keys.some((key) =>
      verify(null, manifest, key, Buffer.from(text, "base64")),
    )
  )
    throw Error(
      "Version " +
        version +
        " is not signed by Script Orchard. Do not install it.",
    );
  const data = JSON.parse(manifest.toString("utf8"));
  if (
    data?.format !== 1 ||
    !products.includes(product) ||
    data.product !== product ||
    data.version !== version ||
    !Array.isArray(data.files)
  )
    throw Error(
      "The signature belongs to another release than version " + version + ".",
    );
  const files = new Map();
  for (const { name, size, sha256 } of data.files) {
    if (
      typeof name !== "string" ||
      files.has(name) ||
      !Number.isSafeInteger(size) ||
      size < 1 ||
      !/^[a-f0-9]{64}$/.test(sha256)
    )
      throw Error(
        "The signed file list of version " + version + " is invalid.",
      );
    files.set(name, { size, sha256 });
  }
  return files;
}
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
module.exports = {
  manifestName,
  signatureName,
  manifestLimit,
  products,
  updateKeys,
  signedFiles,
  sha256,
};

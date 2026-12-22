// Signs releases, so that installed copies accept only updates made by the
// holder of the private key. See "Sign the updates" in CONTRIBUTING.md.
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
} from "node:crypto";
import {
  createReadStream,
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { join, relative, resolve, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import signature from "./signature.cjs";

const {
  manifestName,
  signatureName,
  manifestLimit,
  products,
  updateKeys,
  signedFiles,
} = signature;
const usage = `Usage:
  node packaging/sign.mjs create <new private key file outside this folder>
  node packaging/sign.mjs files <bridge|desktop> <version> <folder>
  node packaging/sign.mjs check <bridge|desktop> <version> <folder>

"files" reads the private key from UPDATE_SIGNING_KEY, or from the file named
in UPDATE_SIGNING_KEY_FILE. ORCHARD_UPDATE_KEYS replaces packaging/update-key.pub.`;
const repository = fileURLToPath(new URL("../", import.meta.url));
const publicFile =
  process.env.ORCHARD_UPDATE_KEYS ||
  join(repository, "packaging", "update-key.pub");
const pem = (key) => key.export({ type: "spki", format: "pem" });

/** The private key never belongs in the repository, so refuse to put it there. */
function create(file) {
  if (!file) throw Error(usage);
  const path = resolve(file),
    inside = relative(repository, path);
  if (!inside.startsWith("..") && !isAbsolute(inside))
    throw Error("Keep the private key outside the repository.");
  const listed = existsSync(publicFile) ? readFileSync(publicFile, "utf8") : "";
  if (listed && updateKeys(publicFile).length > 1)
    throw Error("Two keys are listed. Remove the retired one first.");
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  writeFileSync(path, privateKey.export({ type: "pkcs8", format: "pem" }), {
    flag: "wx",
    mode: 0o600,
    flush: true,
  });
  writeFileSync(publicFile, listed + pem(publicKey));
  console.log(
    `Private key: ${path}\nPublic key added to ${publicFile}\n\n` +
      "Keep an offline copy of the private key. Whoever has it can sign updates,\n" +
      "and without it installed copies accept no further update.",
  );
}
async function describe(folder) {
  const files = [];
  for (const name of readdirSync(folder).sort()) {
    if ([manifestName, signatureName].includes(name)) continue;
    const path = join(folder, name),
      stat = lstatSync(path);
    if (!stat.isFile()) throw Error("Only plain files can be signed: " + name);
    const hash = createHash("sha256");
    for await (const part of createReadStream(path)) hash.update(part);
    files.push({ name, size: stat.size, sha256: hash.digest("hex") });
  }
  if (!files.length) throw Error("Nothing to sign in " + folder);
  return files;
}
async function check(product, version, folder) {
  const keys = updateKeys(publicFile);
  if (!keys) throw Error("No public key at " + publicFile);
  const signed = signedFiles({
    keys,
    product,
    version,
    manifest: readFileSync(join(folder, manifestName)),
    signature: readFileSync(join(folder, signatureName)),
  });
  const present = await describe(folder);
  for (const { name, size, sha256 } of present) {
    const entry = signed.get(name);
    if (!entry || entry.size !== size || entry.sha256 !== sha256)
      throw Error("Not the signed file: " + name);
  }
  if (present.length !== signed.size) throw Error("A signed file is missing.");
  return present.length;
}
async function files(product, version, folder) {
  const { UPDATE_SIGNING_KEY: inline, UPDATE_SIGNING_KEY_FILE: file } =
    process.env;
  if (!inline && !file) throw Error("Set UPDATE_SIGNING_KEY.\n\n" + usage);
  const key = createPrivateKey(inline || readFileSync(file));
  const mine = pem(createPublicKey(key));
  if (!updateKeys(publicFile)?.some((listed) => pem(listed) === mine))
    throw Error("This private key does not match " + publicFile);
  const manifest = Buffer.from(
    JSON.stringify(
      { format: 1, product, version, files: await describe(folder) },
      null,
      2,
    ) + "\n",
  );
  if (manifest.length > manifestLimit) throw Error("Too many files to sign.");
  writeFileSync(join(folder, manifestName), manifest);
  writeFileSync(
    join(folder, signatureName),
    sign(null, manifest, key).toString("base64") + "\n",
  );
}

const [action, product, version, folder] = process.argv.slice(2);
try {
  if (action === "create") create(product);
  else if (["files", "check"].includes(action)) {
    if (
      !products.includes(product) ||
      !/^\d+\.\d+\.\d+(-(preview|rc)\.\d+)?$/.test(version) ||
      !folder
    )
      throw Error(usage);
    if (action === "files") await files(product, version, folder);
    // Read everything back the way an installed copy will.
    const count = await check(product, version, folder);
    console.log(`Verified the signature for ${count} files.`);
  } else throw Error(usage);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

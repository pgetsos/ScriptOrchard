// Fails when Node.js has a security release newer than the packaged version.
import { node } from "./runtime.mjs";

const [major, minor, patch] = node.split(".").map(Number);
const response = await fetch("https://nodejs.org/dist/index.json", {
  signal: AbortSignal.timeout(60000),
});
if (!response.ok) throw Error("nodejs.org returned " + response.status);
const missed = (await response.json()).filter(({ version, security }) => {
  const [a, b, c] = version.slice(1).split(".").map(Number);
  return security && a === major && (b > minor || (b === minor && c > patch));
});
if (missed.length) {
  console.error(
    `Packages carry Node.js ${node}. Security releases since then: ` +
      missed.map((release) => release.version).join(", ") +
      ". Update packaging/runtime.mjs.",
  );
  process.exitCode = 1;
} else console.log(`Node.js ${node} has every security fix of its line.`);

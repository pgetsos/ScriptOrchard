// Fetches the pinned Electron for this computer into release/desktop. After
// changing the version, copy the hashes from SHASUMS256.txt of that release.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { download } from "../runtime.mjs";
import { platform } from "../updates.mjs";

const version = "45.8.2";
const builds = {
  "windows-x64": [
    "win32-x64",
    "995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3",
  ],
  "linux-x64": [
    "linux-x64",
    "fac4e412c83c71d4fe78c098aba46486db84e76e7511bce28dfe914ee2c737a3",
  ],
  "linux-arm64": [
    "linux-arm64",
    "95495383472fad0dd0ad369db46ec53b59ec74b47ce44efc3f67011b8b31eecc",
  ],
  "macos-arm64": [
    "darwin-arm64",
    "4b70082b29acbb746d1a0d4f20290ca7f988f2c07a29a2082b2b3b88bac79b1e",
  ],
  "macos-x64": [
    "darwin-x64",
    "5f24b6b10fdc4c40ca1ff4927cc4f7f29a3743f63230a4970d10c282f5b8ab2f",
  ],
};
if (existsSync("release/desktop")) throw Error("Remove release/desktop first.");
if (!builds[platform]) throw Error("No Electron build for " + platform);
const [name, sha256] = builds[platform];
const file = `electron-v${version}-${name}.zip`;
const zip = await download(
  `https://github.com/electron/electron/releases/download/v${version}/${file}`,
  "release/runtime/" + file,
  sha256,
);
// Both keep the permissions and links that the macOS and Linux builds need.
if (process.platform === "win32")
  execFileSync("7z", ["x", "-bd", zip, "-orelease/desktop"], {
    stdio: "inherit",
  });
else execFileSync("unzip", ["-q", zip, "-d", "release/desktop"]);

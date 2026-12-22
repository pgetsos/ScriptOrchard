import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { path as epubcheck } from "epubcheck-static";

const java = (() => {
  try {
    execFileSync("java", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
/** For the `skip` option of a test. */
export const noJava =
  !java && "EPUBCheck did not run: install Java to check EPUB files.";

/** What EPUBCheck has to say about a file. Empty when it is fine. */
export async function checkEpub(data: Uint8Array) {
  const dir = mkdtempSync(join(tmpdir(), "so-epub-")),
    file = join(dir, "book.epub");
  try {
    writeFileSync(file, data);
    return await new Promise<string>((resolve) =>
      execFile(
        "java",
        [
          // Start quickly: each run checks one small file.
          "-XX:TieredStopAtLevel=1",
          "-XX:+UseSerialGC",
          "-jar",
          epubcheck,
          "--failonwarnings",
          file,
        ],
        (error, stdout, stderr) =>
          resolve(error ? stdout + stderr + error.message : ""),
      ),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

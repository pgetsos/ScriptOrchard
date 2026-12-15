import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

// Only the installed bridge reads and writes the credential. Never pass it
// through the browser, command line, logs or an intermediate file.
export async function pairSubscriptions({ dir, host, port, verify, run }) {
  if (
    !/^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*$/.test(host || "") ||
    !/^\d{1,5}$/.test(port) ||
    +port < 1 ||
    +port > 65535
  )
    throw Error("Choose a trusted SSH workspace first.");
  const remote =
    run ??
    (async (command) => {
      try {
        const { stdout } = await exec(
          "ssh",
          [
            "-T",
            "-o",
            "BatchMode=yes",
            "-o",
            "StrictHostKeyChecking=yes",
            "-o",
            "ForwardAgent=no",
            "-o",
            "ClearAllForwardings=yes",
            host,
            command,
          ],
          { timeout: 10000, maxBuffer: 128 * 1024, windowsHide: true },
        );
        return stdout;
      } catch {
        throw Error(
          "Check Docker access over SSH and DESKTOP_COMPUTE=1 on the server.",
        );
      }
    });
  const rows = await remote("docker ps --format '{{.ID}} {{.Ports}}'");
  const matches = rows.split(/\r?\n/).filter(
    (line) =>
      /^[a-f0-9]{12} /.test(line) &&
      line
        .slice(13)
        .split(/,\s*/)
        .some((mapping) =>
          ["127.0.0.1", "0.0.0.0"].some(
            (ip) =>
              mapping.startsWith(ip + ":" + port + "->") &&
              mapping.endsWith("/tcp"),
          ),
        ),
  );
  if (matches.length !== 1)
    throw Error(
      "No unique Docker container on the SSH port. Check the port or pair manually.",
    );
  const key = (
    await remote(
      "docker exec " + matches[0].slice(0, 12) + " cat /data/compute.key",
    )
  ).trim();
  if (!/^[a-f0-9]{64}$/.test(key) || !(await verify(key)))
    throw Error(
      "Pairing failed. Check the server version, port and DESKTOP_COMPUTE=1.",
    );
  try {
    writeFileSync(join(dir, "subscriptions.key"), key, {
      flag: "wx",
      mode: 0o600,
    });
  } catch {
    throw Error(
      "Could not save subscriptions.key. Check permissions or an existing pairing.",
    );
  }
  return key;
}

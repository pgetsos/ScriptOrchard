import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { tmpdir } from "node:os";

// The bridge and Desktop share this untyped module.
const { cliPaths, generate, signIn } = await import(String("../providers.mjs"));

const windows = process.platform === "win32";
const exe = (name: string) => (windows ? name + ".exe" : name);
function scratch(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "orchard-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let age = 0;
  return {
    dir,
    // Later calls create newer files.
    add(...path: string[]) {
      const file = join(dir, ...path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, "");
      const time = 1_700_000_000 + ++age * 60;
      utimesSync(file, time, time);
      return file;
    },
  };
}
// Leave out a copy that this checkout may have under integrations.
const found = (home: ReturnType<typeof scratch>, name: string, env: object) =>
  cliPaths(name, env as NodeJS.ProcessEnv, home.dir).filter((path: string) =>
    path.startsWith(home.dir),
  );

test("a CLI outside PATH is found in its install folder and editor extensions", (t) => {
  const home = scratch(t);
  const extension = home.add(
    ".vscode/extensions/anthropic.claude-code-2.1.0/resources/native-binary",
    exe("claude"),
  );
  const newer = home.add(
    ".vscode/extensions/anthropic.claude-code-2.2.0/resources/native-binary",
    exe("claude"),
  );
  assert.deepEqual(found(home, "claude", {}), [newer, extension]);
  const standard = home.add(".local/bin", exe("claude"));
  assert.equal(found(home, "claude", {})[0], standard);
  // An explicit PATH entry wins. Relative entries are never searched.
  const chosen = home.add("tools", exe("claude"));
  assert.equal(
    found(home, "claude", {
      PATH: ["relative", dirname(chosen)].join(delimiter),
    })[0],
    chosen,
  );
  assert.deepEqual(found(home, "codex", {}), []);
});

test(
  "Windows finds the CLI inside the Claude and Codex apps and npm packages",
  { skip: !windows && "Windows install folders" },
  (t) => {
    const home = scratch(t);
    const env = {
      LocalAppData: join(home.dir, "Local"),
      APPDATA: join(home.dir, "Roaming"),
    };
    assert.deepEqual(found(home, "claude", env), []);
    const store = home.add(
      "Local/Packages/Claude_abc/LocalCache/Roaming/Claude/claude-code/2.1.1/claude.exe",
    );
    const roaming = home.add("Roaming/Claude/claude-code/2.1.2/claude.exe");
    const old = home.add(
      "Local/Claude-Data/claude_x/claude-code/2.1.9/aaaa/claude.exe",
    );
    // Sorts before 2.1.9 as text but is the newer install.
    const app = home.add(
      "Local/Claude-Data/claude_x/claude-code/2.1.10/bbbb/claude.exe",
    );
    assert.deepEqual(found(home, "claude", env), [app, old, roaming, store]);
    // npm adds a .cmd shim to PATH. The program is in its package.
    home.add("node/claude.cmd");
    const npm = home.add(
      "node/node_modules/@anthropic-ai/claude-code/bin/claude.exe",
    );
    assert.equal(
      found(home, "claude", { ...env, Path: join(home.dir, "node") })[0],
      npm,
    );

    const codex = home.add("Local/OpenAI/Codex/bin/1111/codex.exe");
    // The last folder by name holds no program.
    home.add("Local/OpenAI/Codex/bin/ffff/readme.txt");
    assert.deepEqual(found(home, "codex", env), [codex]);
  },
);

test("a failed or cancelled sign-in reports why and can be tried again", async (t) => {
  const before = process.env.WRITER_CODEX;
  t.after(() => {
    if (before === undefined) delete process.env.WRITER_CODEX;
    else process.env.WRITER_CODEX = before;
  });
  // Node.js finds no "login" script in the empty folder and exits with an error.
  process.env.WRITER_CODEX = process.execPath;
  const open = new AbortController().signal;
  const first = signIn("codex", open);
  await assert.rejects(signIn("codex", open), /already open/);
  await assert.rejects(first, /did not finish/);
  await assert.rejects(signIn("codex", AbortSignal.abort()), /cancelled/);
  await assert.rejects(signIn("codex", open), /did not finish/);
});

test("sign-in can reach the desktop session, but not other variables", async (t) => {
  const home = scratch(t);
  const file = join(home.dir, "seen.json");
  writeFileSync(
    join(home.dir, "codex.mjs"),
    `import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(file)}, JSON.stringify(process.env));`,
  );
  const given: Record<string, string> = {
    WRITER_CODEX: join(home.dir, "codex.mjs"),
    WAYLAND_DISPLAY: "wayland-9",
    DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/0/bus",
    WRITER_PASSWORD: "private",
  };
  const before = Object.keys(given).map((key) => [key, process.env[key]]);
  t.after(() => {
    for (const [key, value] of before)
      if (value === undefined) delete process.env[key!];
      else process.env[key!] = value;
  });
  Object.assign(process.env, given);
  await signIn("codex", new AbortController().signal);
  const seen = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(seen.WAYLAND_DISPLAY, "wayland-9");
  assert.equal(seen.DBUS_SESSION_BUS_ADDRESS, given.DBUS_SESSION_BUS_ADDRESS);
  assert.equal(seen.WRITER_PASSWORD, undefined);
});

test("Claude Code's reply survives an odd line, and a tool event stops it", async (t) => {
  const home = scratch(t);
  const program = join(home.dir, "claude.mjs");
  const before = process.env.WRITER_CLAUDE;
  t.after(() => {
    if (before === undefined) delete process.env.WRITER_CLAUDE;
    else process.env.WRITER_CLAUDE = before;
  });
  process.env.WRITER_CLAUDE = program;
  const answer = (lines: unknown[], after = "") =>
    writeFileSync(
      program,
      `if (process.argv[2] === "auth")
  console.log(JSON.stringify({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "max" }));
else {
  for (const line of ${JSON.stringify(lines)})
    console.log(typeof line === "string" ? line : JSON.stringify(line));
  ${after}
}`,
    );
  const text = (value: string) => ({
    type: "stream_event",
    event: {
      type: "content_block_delta",
      delta: { type: "text_delta", text: value },
    },
  });
  const ask = (heard: string[]) =>
    generate(
      "Claude · Sonnet",
      "Hi",
      new AbortController().signal,
      (part: string) => heard.push(part),
    );
  answer([
    text("Once "),
    "a notice that is not JSON",
    text("upon"),
    { type: "result", result: "Once upon", usage: { output_tokens: 2 } },
  ]);
  const heard: string[] = [];
  assert.equal(await ask(heard), "Once upon");
  assert.deepEqual(heard, ["Once ", "upon"]);
  // It would run on for a minute. The event ends it at once.
  answer(
    [
      {
        type: "stream_event",
        event: {
          type: "content_block_start",
          content_block: { type: "tool_use" },
        },
      },
    ],
    "setTimeout(() => {}, 60000);",
  );
  const started = Date.now();
  await assert.rejects(ask([]), /tried to use a tool/);
  assert.ok(Date.now() - started < 30000);
});

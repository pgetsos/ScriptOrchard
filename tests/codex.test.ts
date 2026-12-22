import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const { generate, providers, quietCodex, options } = await import(
  String("../providers.mjs")
);
const { activeFeatures, codexReply, offeredTools } = await import(
  String("../codex.mjs")
);
const model = options[0];
const real = process.env.TEST_CODEX;

// Behaves like Codex: tools come from features, from the model and, in a
// stubborn copy, from neither. It logs how it was started.
const cli = `
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
const { log, extra, events } = JSON.parse(readFileSync(new URL("./options.json", import.meta.url), "utf8"));
const args = process.argv.slice(2);
const home = process.env.CODEX_HOME || "";
appendFileSync(log, JSON.stringify({ args, home: home && readdirSync(home), files: readdirSync(".") }) + "\\n");
const features = { shell_tool: ["stable", true], view_image: ["stable", true], secret_auth_storage: ["stable", true], old_tool: ["removed", true], code_mode: ["under development", false] };
if (args[0] === "features")
  for (const [name, [stage, on]] of Object.entries(features)) console.log(name.padEnd(30), stage.padEnd(20), on);
else if (args[0] === "debug")
  console.log(JSON.stringify({ models: [{ slug: "best", shell_type: "unified_exec", tool_mode: "code_mode_only", experimental_supported_tools: ["clock"] }] }));
else if (args[0] === "login") console.error("Logged in using ChatGPT");
else if (args[0] === "exec") {
  const value = (key) => args.find((a, i) => args[i - 1] === "-c" && a.startsWith(key + "="))?.slice(key.length + 1);
  const off = args.filter((_, i) => args[i - 1] === "--disable");
  const catalog = value("model_catalog_json");
  const model = catalog ? JSON.parse(readFileSync(JSON.parse(catalog), "utf8")).models[0] : { tool_mode: "code_mode_only", experimental_supported_tools: [] };
  const tools = [...extra, ...model.experimental_supported_tools];
  if (model.tool_mode !== "direct") tools.push("exec");
  if (!off.includes("shell_tool") && model.shell_type !== "disabled") tools.push("exec_command");
  if (!off.includes("view_image")) tools.push("view_image");
  const input = readFileSync(0, "utf8");
  if (value("model_provider") === '"check"') {
    const url = /base_url="([^"]+)"/.exec(value("model_providers.check"))[1];
    const response = await fetch(url + "/responses", {
      method: "POST",
      headers: { "User-Agent": "codex_exec/9.9.9 (test)" },
      body: JSON.stringify({ model: model.slug, input: [{ type: "additional_tools", tools: [{ type: "namespace", name: "functions", tools: tools.map((name) => ({ type: "function", name })) }] }, { role: "user", content: input }] }),
    });
    const text = /"text":"([^"]*)"/.exec(await response.text())[1];
    console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text } }));
  } else for (const event of events) {
    console.log(typeof event === "string" ? event : JSON.stringify(event));
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
`;
const said = (text: string) => ({
  type: "item.completed",
  item: { type: "agent_message", text },
});
function fake(
  t: TestContext,
  options: { extra?: string[]; events?: unknown[] },
) {
  const dir = mkdtempSync(join(tmpdir(), "orchard-codex-"));
  const log = join(dir, "log"),
    before = process.env.WRITER_CODEX;
  writeFileSync(join(dir, "codex.mjs"), cli);
  writeFileSync(
    join(dir, "options.json"),
    JSON.stringify({ log, extra: [], events: [], ...options }),
  );
  process.env.WRITER_CODEX = join(dir, "codex.mjs");
  t.after(() => {
    if (before === undefined) delete process.env.WRITER_CODEX;
    else process.env.WRITER_CODEX = before;
    rmSync(dir, { recursive: true, force: true });
  });
  return () =>
    readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
      // Replies, without the rehearsal.
      .filter((run) => !run.args.includes('model_provider="check"'));
}
const open = () => new AbortController().signal;

test("a reply is written without tools, in an empty folder, and survives an odd line", async (t) => {
  const runs = fake(t, {
    events: [
      { type: "thread.started" },
      "Reading prompt from stdin...",
      "null",
      { type: "item.completed", item: { type: "reasoning", text: "Hm" } },
      said("The lamp went out."),
      { type: "turn.completed", usage: { output_tokens: 6 } },
    ],
  });
  const parts: string[] = [];
  const text = await generate(model, "Go on", open(), (s: string) =>
    parts.push(s),
  );
  assert.equal(text, "The lamp went out.");
  assert.deepEqual(parts, ["The lamp went out."]);
  const all = runs();
  const { args, files } = all.find((run) => run.args[0] === "exec");
  assert.deepEqual(files, []);
  const off = args.filter(
    (_: string, i: number) => args[i - 1] === "--disable",
  );
  // Sign-in storage has to stay on, and a removed feature is no longer known.
  assert.deepEqual(off, ["shell_tool", "view_image"]);
  assert.ok(args.includes('forced_login_method="chatgpt"'));
  // The person's own settings must not decide which features are listed.
  assert.deepEqual(all.find((run) => run.args[0] === "features").home, []);
  const status = await providers(false);
  assert.equal(status.codexStatus, "connected");
  assert.equal(status.usage[model], 6);
});

test("a version that still offers a tool is refused before it sees any writing", async (t) => {
  const runs = fake(t, { extra: ["read_disk"], events: [said("Unsafe")] });
  await assert.rejects(
    generate(model, "Go on", open()),
    /Codex 9\.9\.9 would let the model use tools .*read_disk/,
  );
  assert.equal(
    runs().some((run) => run.args[0] === "exec"),
    false,
  );
  const status = await providers(false);
  assert.equal(status.chatgpt, false);
  assert.equal(status.codexStatus, "update needed");
  assert.match(status.codexNote, /Update Codex/);
});

test("a tool event stops the reply", async (t) => {
  fake(t, {
    events: [
      said("First"),
      { type: "item.started", item: { type: "command_execution" } },
      said("Second"),
    ],
  });
  const parts: string[] = [];
  await assert.rejects(
    generate(model, "Go on", open(), (s: string) => parts.push(s)),
    /tried to use a tool/,
  );
  assert.deepEqual(parts, ["First"]);
});

test("Codex output is read by meaning, not by position", () => {
  assert.deepEqual(
    activeFeatures("a stable  true\nb removed true\nc x false"),
    ["a"],
  );
  assert.deepEqual(
    offeredTools({
      tools: [{ type: "web_search" }],
      input: [{ tools: [{ name: "n", tools: [{ name: "inner" }] }] }],
    }),
    ["web_search", "inner"],
  );
  const reply = codexReply();
  assert.equal(reply.push('{"type":"item.completed","item":{"ty'), true);
  assert.equal(reply.push('pe":"agent_message","text":"Yes"}}'), true);
  assert.equal(reply.end().text, "Yes");
  assert.equal(codexReply().push('{"type":"exec.started"}\n'), false);
});

// Starts the real CLI against a local stand-in for the provider. It needs no
// account and sends nothing out: TEST_CODEX=/path/to/codex
test(
  "the installed Codex offers no tools",
  { skip: !real && "Set TEST_CODEX to the Codex program" },
  async () => {
    const home = process.env.CODEX_HOME;
    assert.ok(
      home && !existsSync(join(home, "auth.json")),
      "Set CODEX_HOME to a folder without a sign-in",
    );
    mkdirSync(home, { recursive: true });
    const { version, args } = await quietCodex(real);
    console.log("Codex " + version);
    assert.ok(args(() => "models.json").includes("--ephemeral"));
  },
);

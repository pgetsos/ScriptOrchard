// Codex is a coding agent. Writers only want its text, so every tool it knows
// is switched off, and a local rehearsal checks what a model would be offered
// before any writing is sent.
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { once } from "node:events";

const known = (message) => Object.assign(Error(message), { expose: true });
// Sign-in and network behaviour. Nothing here gives the model a tool.
const keep = new Set([
  "secret_auth_storage",
  "enable_request_compression",
  "system_proxy_fallback",
  "unbounded_connection_retries",
]);
// These can only write a note in the reply. Older versions always offer them.
const harmless = new Set(["update_plan", "request_user_input"]);

/** Names of the features a new installation has switched on. */
export function activeFeatures(list) {
  return list
    .split(/\r?\n/)
    .map((line) => /^([a-z0-9_.]+)\s+(.*\S)\s+true\s*$/.exec(line))
    .filter((match) => match && match[2] !== "removed" && !keep.has(match[1]))
    .map((match) => match[1]);
}

/**
 * The model catalogue without tools. Some tools belong to a model instead of
 * a feature, so switching features off leaves them in place.
 */
export function quietModels(catalog) {
  const without = {
    shell_type: "disabled",
    apply_patch_tool_type: null,
    experimental_supported_tools: [],
    tool_mode: "direct",
    multi_agent_version: null,
    supports_search_tool: false,
    node_repl_disabled: true,
    input_modalities: ["text"],
  };
  if (!Array.isArray(catalog?.models) || !catalog.models.length)
    throw Error("No models");
  return {
    ...catalog,
    models: catalog.models.map((model) => ({
      ...model,
      ...Object.fromEntries(
        Object.entries(without).filter(([key]) => key in model),
      ),
    })),
  };
}

/** Arguments for one reply. `models` is the path of a quiet catalogue. */
export function codexArgs(features, models) {
  const settings = [
    'approval_policy="never"',
    'web_search="disabled"',
    'forced_login_method="chatgpt"',
    "project_doc_max_bytes=0",
    "tools.experimental_request_user_input.enabled=false",
    "tools.update_plan.enabled=false",
    "skills.include_instructions=false",
    "skills.bundled.enabled=false",
    "include_permissions_instructions=false",
    "include_apps_instructions=false",
    "include_collaboration_mode_instructions=false",
    // Leaves out the working folder, which holds the account name.
    "include_environment_context=false",
    ...(models ? ["model_catalog_json=" + JSON.stringify(models)] : []),
  ];
  return [
    "exec",
    "--ignore-user-config",
    "--ignore-rules",
    "--ephemeral",
    "--skip-git-repo-check",
    "--sandbox",
    "read-only",
    ...features.flatMap((name) => ["--disable", name]),
    ...settings.flatMap((value) => ["-c", value]),
    "--json",
    "-",
  ];
}

/** Every tool named anywhere in a request to the model. */
export function offeredTools(request) {
  const names = [];
  (function walk(value, depth) {
    if (!value || typeof value !== "object" || depth > 12) return;
    for (const [key, item] of Object.entries(value)) {
      if (key === "tools" && Array.isArray(item))
        for (const tool of item)
          if (!Array.isArray(tool?.tools))
            names.push(String(tool?.name || tool?.type || "unnamed"));
      walk(item, depth + 1);
    }
  })(request, 0);
  return names;
}

/**
 * Collects a reply from Codex's event lines. Odd lines are skipped. An event
 * that is neither text nor usage means a tool is in play, so `push` returns
 * false and the caller stops the process.
 */
export function codexReply(onText = () => {}) {
  const reply = { text: "", tokens: undefined, unexpected: "" };
  let pending = "";
  function read(line) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    if (!event || typeof event !== "object") return;
    const { type, item } = event;
    if (typeof type !== "string") return;
    if (type.startsWith("item.")) {
      const kind = String(item?.type);
      if (!["agent_message", "reasoning", "error"].includes(kind))
        reply.unexpected ||= kind;
      else if (
        type === "item.completed" &&
        kind === "agent_message" &&
        typeof item.text === "string"
      ) {
        reply.text = item.text;
        onText(item.text);
      }
    } else if (type === "turn.completed")
      reply.tokens = event.usage?.output_tokens;
    else if (!/^(thread\.started|turn\.started|turn\.failed|error)$/.test(type))
      reply.unexpected ||= type;
  }
  reply.push = (chunk) => {
    const lines = (pending + chunk).split("\n");
    pending = lines.pop();
    for (const line of lines) if (!reply.unexpected) read(line);
    return !reply.unexpected;
  };
  reply.end = () => {
    if (pending && !reply.unexpected) read(pending);
    pending = "";
    return reply;
  };
  return reply;
}

/**
 * Stands in for the provider on this computer. Codex sends it the request it
 * would send for real, so the tools in it can be read before any are offered.
 */
async function rehearse(start, features, models) {
  const path = "/" + randomUUID();
  let request, version;
  const server = createServer((req, res) => {
    if (req.method !== "POST" || !req.url.startsWith(path + "/"))
      return res.writeHead(404).end();
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (part) => {
      body += part;
      if (body.length > 4000000) req.destroy();
    });
    req.on("end", () => {
      try {
        request = JSON.parse(body);
      } catch {
        return res.writeHead(400).end();
      }
      version = /\/(\d[\w.-]*)/.exec(req.headers["user-agent"] || "")?.[1];
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const response = {
        id: "check",
        usage: {
          input_tokens: 1,
          input_tokens_details: null,
          output_tokens: 1,
          output_tokens_details: null,
          total_tokens: 2,
        },
      };
      for (const event of [
        { type: "response.created", response: { id: "check" } },
        {
          type: "response.output_item.done",
          item: {
            type: "message",
            role: "assistant",
            id: "check",
            content: [{ type: "output_text", text: "Ready" }],
          },
        },
        { type: "response.completed", response },
      ])
        res.write(
          "event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n",
        );
      res.end();
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const provider = {
      name: "check",
      base_url: "http://127.0.0.1:" + server.address().port + path,
      wire_api: "responses",
    };
    const reply = codexReply();
    await start(
      (file) => {
        const args = codexArgs(features, models && file(models)).filter(
          // The rehearsal has no account.
          (value, i, all) =>
            !value.startsWith("forced_login_method") &&
            !all[i + 1]?.startsWith("forced_login_method"),
        );
        return [
          ...args.slice(0, -2),
          "-c",
          'model_provider="check"',
          "-c",
          "model_providers.check={" +
            Object.entries(provider)
              .map(([key, value]) => key + "=" + JSON.stringify(value))
              .join(",") +
            "}",
          ...args.slice(-2),
        ];
      },
      {
        input: "Say ready.",
        empty: true,
        onData: (chunk) => reply.push(chunk),
      },
    );
    return { request, version, reply: reply.end() };
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

/**
 * Finds out how to run this copy of Codex without tools, or refuses to.
 * `start(args, options)` runs it once. `args` may be a function that is given
 * `file(text)`, which saves a private file for that run and returns its path.
 * With `empty`, Codex sees a new home folder instead of the person's own.
 */
export async function checkCodex(start) {
  const listed = await start(["features", "list"], { empty: true });
  const features = activeFeatures(listed.out);
  if (listed.code !== 0 || !features.length)
    throw known(
      "This version of Codex cannot run without tools. Update Codex, then try again.",
    );
  let models;
  // The first asks the provider which models the account has.
  for (const options of [[], ["--bundled"]])
    try {
      const { out } = await start(["debug", "models", ...options]);
      models = JSON.stringify(quietModels(JSON.parse(out)));
      break;
    } catch {}
  const { request, version, reply } = await rehearse(start, features, models);
  if (!request)
    throw Error("Could not check Codex. Try again in a few minutes.");
  const tools = [...new Set(offeredTools(request))].filter(
    (name) => !harmless.has(name),
  );
  const name = "Codex" + (version ? " " + version : "");
  if (tools.length)
    throw known(
      name +
        " would let the model use tools on this computer (" +
        tools.slice(0, 3).join(", ").slice(0, 80) +
        "). Update Codex, then try again.",
    );
  if (reply.unexpected || !reply.text)
    throw known(
      name +
        " answers in a way Script Orchard does not know yet. Check for updates of both.",
    );
  return {
    version,
    args: (file) => codexArgs(features, models && file(models)),
  };
}

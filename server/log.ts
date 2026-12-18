// Structured JSON-line logs: info and debug to stdout, warnings and errors to
// stderr. Callers pass identifiers and metadata only. Never log passwords,
// cookies, tokens, API keys, prompts or manuscript text.
export type Level = "debug" | "info" | "warn" | "error";
const order: Record<Level, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};
const configured = String(process.env.LOG_LEVEL || "info").toLowerCase();
const threshold = order[configured as Level] ?? order.info;
const secret = /pass(word)?|cookie|token|secret|authorization|api.?key/i;
// Hides credentials in URLs, such as http://user:secret@host.
const clean = (text: string) =>
  text.replace(/\/\/[^/\s:@]+:[^/\s@]+@/g, "//[redacted]@").slice(0, 500);
export function describe(error: unknown, depth = 0): Record<string, unknown> {
  if (!(error instanceof Error)) return { message: clean(String(error)) };
  const code = (error as { code?: unknown }).code;
  // JSON.parse messages quote their input, which can be writing.
  const quoted = error instanceof SyntaxError;
  return {
    name: error.name,
    message: quoted
      ? "Invalid JSON or syntax (input omitted)"
      : clean(error.message),
    ...(typeof code === "string" || typeof code === "number" ? { code } : {}),
    stack: error.stack
      ?.split("\n")
      .filter((line, i) => (quoted ? /^\s+at /.test(line) : i < 12))
      .slice(0, 12)
      .map(clean)
      .join("\n"),
    ...(error.cause !== undefined && depth < 2
      ? { cause: describe(error.cause, depth + 1) }
      : {}),
  };
}
export function log(
  level: Level,
  msg: string,
  fields: Record<string, unknown> = {},
) {
  if (order[level] < threshold) return;
  const entry: Record<string, unknown> = {
    time: new Date().toISOString(),
    level,
    msg,
  };
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    entry[key] = secret.test(key)
      ? "[redacted]"
      : key === "error"
        ? describe(value)
        : value;
  }
  const line = JSON.stringify(entry) + "\n";
  if (order[level] >= order.warn) process.stderr.write(line);
  else process.stdout.write(line);
}
const recent = new Map<string, number>();
// Repeated failures, such as an absent Ollama service, log once per interval.
export function logEvery(
  key: string,
  ms: number,
  level: Level,
  msg: string,
  fields: Record<string, unknown> = {},
) {
  const now = Date.now();
  if ((recent.get(key) ?? -Infinity) > now - ms) return;
  if (recent.size > 500) recent.clear();
  recent.set(key, now);
  log(level, msg, fields);
}
// Shows the address of a configured service without credentials or query.
export function safeUrl(value: string | undefined) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.origin + url.pathname.replace(/\/$/, "");
  } catch {
    return "invalid";
  }
}

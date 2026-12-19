import { useEffect, useState } from "react";
import { api } from "./store";
type Settings = {
  source: "environment" | "settings" | "none";
  baseUrl: string;
  keySaved: boolean;
  keyUnreadable: boolean;
  models: string[];
  editors: boolean;
};
// Owner settings for an OpenAI-compatible endpoint, shown in Connect AI.
// The server keeps the API key and only reports whether one is saved.
export function ApiEndpoint() {
  const [info, set] = useState<Settings>(),
    [baseUrl, setBase] = useState(""),
    [apiKey, setKey] = useState(""),
    [models, setModels] = useState(""),
    [editors, setEditors] = useState(false),
    [status, say] = useState(""),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  function show(next: Settings) {
    set(next);
    setBase(next.baseUrl);
    setModels(next.models.join(", "));
    setEditors(next.editors);
  }
  useEffect(() => {
    api<Settings>("ai-endpoint")
      .then(show)
      .catch((e) => fail(e.message));
  }, []);
  async function run(task: () => Promise<void>) {
    wait(true);
    fail("");
    say("");
    try {
      await task();
    } catch (e: any) {
      fail(e.message);
    } finally {
      wait(false);
    }
  }
  const save = (extra: Record<string, unknown> = {}) =>
    run(async () => {
      const fixed = info?.source === "environment";
      show(
        await api<Settings>("ai-endpoint", "PUT", {
          editors,
          ...(fixed ? {} : { baseUrl, models, ...(apiKey ? { apiKey } : {}) }),
          ...extra,
        }),
      );
      setKey("");
      say("Saved. Choose Refresh models in Assistant.");
    });
  const fixed = info?.source === "environment";
  return (
    <details open={!!info?.baseUrl || undefined}>
      <summary>Use an OpenAI-compatible API</summary>
      <p>
        Connect LM Studio, llama.cpp, vLLM, OpenRouter or a hosted API. Models
        appear as <code>API · name</code>. Requests send the selected context to
        this address. Automatic summaries and checks keep using Ollama.
      </p>
      {!info && !error && <small>Loading…</small>}
      {info && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {fixed && (
            <small>
              Configured on the server with <code>OPENAI_BASE_URL</code>. Edit
              the environment and restart to change the address, key or models.
            </small>
          )}
          <label>
            Base URL
            <input
              type="url"
              placeholder="http://127.0.0.1:1234/v1"
              disabled={fixed}
              value={baseUrl}
              onChange={(e) => setBase(e.target.value)}
            />
          </label>
          <label>
            API key{" "}
            {info.keyUnreadable
              ? "· saved key unreadable, enter it again"
              : info.keySaved
                ? "· key saved"
                : "· optional for local servers"}
            <input
              type="password"
              autoComplete="off"
              disabled={fixed}
              placeholder={
                info.keySaved ? "Leave blank to keep the saved key" : ""
              }
              value={apiKey}
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
          <label>
            Allowed models · optional, comma separated
            <input
              disabled={fixed}
              placeholder="All models the endpoint lists"
              value={models}
              onChange={(e) => setModels(e.target.value)}
            />
          </label>
          {!window.orchard && (
            <label>
              <input
                type="checkbox"
                checked={editors}
                onChange={(e) => setEditors(e.target.checked)}
              />
              Allow editors to use these models
            </label>
          )}
          <div className="flow">
            <button className="primary" disabled={busy}>
              Save
            </button>
            <button
              type="button"
              disabled={busy || !info.baseUrl}
              onClick={() =>
                run(async () => {
                  const result = await api<{ models: string[] }>(
                    "ai-endpoint/test",
                    "POST",
                  );
                  say(
                    result.models.length
                      ? "Connected · " +
                          result.models.length +
                          (result.models.length === 1 ? " model" : " models")
                      : "Connected, but no allowed models were listed.",
                  );
                })
              }
            >
              Test connection
            </button>
            {!fixed && info.keySaved && (
              <button
                type="button"
                disabled={busy}
                onClick={() => save({ clearKey: true })}
              >
                Remove key
              </button>
            )}
            {!fixed && info.baseUrl && (
              <button
                type="button"
                className="danger"
                disabled={busy}
                onClick={() => save({ baseUrl: "", clearKey: true })}
              >
                Disconnect
              </button>
            )}
          </div>
        </form>
      )}
      {status && <small role="status">{status}</small>}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}

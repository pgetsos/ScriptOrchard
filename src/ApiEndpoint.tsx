import { useEffect, useState } from "react";
import { api } from "./store";
import { plural, T, t } from "./i18n";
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
      .catch((e) => fail(t(e)));
  }, []);
  async function run(task: () => Promise<void>) {
    wait(true);
    fail("");
    say("");
    try {
      await task();
    } catch (e: any) {
      fail(t(e));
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
      say(t("Saved. Choose Refresh models in Assistant."));
    });
  const fixed = info?.source === "environment";
  return (
    <details open={!!info?.baseUrl || undefined}>
      <summary>{t("Use an OpenAI-compatible API")}</summary>
      <p>
        <T
          text="Connect LM Studio, llama.cpp, vLLM, OpenRouter or a hosted API. Models appear as <1>API · name</1>. Requests send the selected context to this address. Automatic summaries and checks keep using Ollama."
          parts={{ 1: <code /> }}
        />
      </p>
      {!info && !error && <small>{t("Loading…")}</small>}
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
              <T
                text="Configured on the server with <1/>. Edit the environment and restart to change the address, key or models."
                parts={{ 1: <code>OPENAI_BASE_URL</code> }}
              />
            </small>
          )}
          <label>
            {t("Base URL")}
            <input
              type="url"
              placeholder="http://127.0.0.1:1234/v1"
              disabled={fixed}
              value={baseUrl}
              onChange={(e) => setBase(e.target.value)}
            />
          </label>
          <label>
            {info.keyUnreadable
              ? t("API key · saved key unreadable, enter it again")
              : info.keySaved
                ? t("API key · key saved")
                : t("API key · optional for local servers")}
            <input
              type="password"
              autoComplete="off"
              disabled={fixed}
              placeholder={
                info.keySaved ? t("Leave blank to keep the saved key") : ""
              }
              value={apiKey}
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
          <label>
            {t("Allowed models · optional, comma separated")}
            <input
              disabled={fixed}
              placeholder={t("All models the endpoint lists")}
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
              {t("Allow editors to use these models")}
            </label>
          )}
          <div className="flow">
            <button className="primary" disabled={busy}>
              {t("Save")}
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
                      ? plural(result.models.length, {
                          one: "Connected · {n} model",
                          other: "Connected · {n} models",
                        })
                      : t("Connected, but no allowed models were listed."),
                  );
                })
              }
            >
              {t("Test connection")}
            </button>
            {!fixed && info.keySaved && (
              <button
                type="button"
                disabled={busy}
                onClick={() => save({ clearKey: true })}
              >
                {t("Remove key")}
              </button>
            )}
            {!fixed && info.baseUrl && (
              <button
                type="button"
                className="danger"
                disabled={busy}
                onClick={() => save({ baseUrl: "", clearKey: true })}
              >
                {t("Disconnect")}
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

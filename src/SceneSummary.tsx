import { Sparkles } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import type { Scene } from "../shared/model";
import { findScene } from "./sceneText";
import { api, book, type Studio } from "./store";
import { t } from "./i18n";

/** Whether the summary is shown, remembered for each scene. */
export function useSummary(
  s: Studio,
  scene: Scene,
  dirty: { current: boolean },
) {
  const [automatic, automate] = useState(false),
    [proposal, propose] = useState(""),
    [message, notify] = useState("");
  const summaryKey = "summary:" + book + ":" + scene.id;
  const [shown, show] = useState(
    () => localStorage.getItem(summaryKey) === "true",
  );
  useEffect(
    () => localStorage.setItem(summaryKey, String(shown)),
    [shown, summaryKey],
  );
  const save = useEffectEvent(() => s.save());
  useEffect(() => {
    propose("");
    notify("");
    if (!automatic || !dirty.current || !scene.body) return;
    const ctl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        notify(t("Drafting a local summary…"));
        const rev = await save(),
          models = await api<string[]>("models", "GET", undefined, ctl.signal);
        const model = models
          .filter((m) => !/^(ChatGPT|Claude|API) · /.test(m))
          .sort(
            (a, b) =>
              Number(b === localStorage.getItem("model")) -
              Number(a === localStorage.getItem("model")),
          )[0];
        if (!model) throw Error("Start Ollama to draft summaries locally.");
        const reply = await api(
          "chat",
          "POST",
          {
            rev,
            model,
            scene: scene.id,
            prompt:
              // not translated: for the model
              "Summarize this scene in two short sentences, focusing on changes and unresolved stakes. Return only the summary.",
            scope: "Scene",
            chat: "",
            auto: false,
            extra: [],
            lore: false,
            characters: false,
          },
          ctl.signal,
        );
        if (ctl.signal.aborted) return;
        dirty.current = false;
        propose(reply.content);
        notify("");
      } catch (e: any) {
        if (!ctl.signal.aborted) notify(t(e));
      }
    }, 8000);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [scene.id, scene.body, automatic, dirty]);
  return { automatic, automate, proposal, propose, message, shown, show };
}

export function SceneSummary({
  s,
  scene,
  summary: { automatic, automate, proposal, propose, message },
  summarize,
}: {
  s: Studio;
  scene: Scene;
  summary: ReturnType<typeof useSummary>;
  summarize: () => void;
}) {
  const { update } = s;
  return (
    <div className="summary">
      {t("Scene summary")}{" "}
      <button type="button" onClick={summarize}>
        <Sparkles />
        {t("Summarize scene")}
      </button>
      <textarea
        data-size-key={"summary:" + scene.id}
        dir="auto"
        value={scene.summary}
        rows={4}
        onChange={(e) =>
          update((p) => (findScene(p, scene.id)!.summary = e.target.value))
        }
      />
      <label>
        <input
          type="checkbox"
          checked={automatic}
          onChange={(e) => automate(e.target.checked)}
        />
        {t(
          "Draft a local summary after 8 seconds of inactivity while editing this scene",
        )}
      </label>
      {message && <small>{message}</small>}
      {proposal && (
        <div>
          <p>{proposal}</p>
          <button
            onClick={() => {
              update((p) => (findScene(p, scene.id)!.summary = proposal));
              propose("");
            }}
          >
            {t("Use summary")}
          </button>
          <button onClick={() => propose("")}>{t("Dismiss")}</button>
        </div>
      )}
    </div>
  );
}

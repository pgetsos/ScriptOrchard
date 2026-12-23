import { useEffect, useRef, useState } from "react";
import type { Line } from "../../shared/model";
import { statuses } from "../../shared/production";
import { mediaSrc, storeAudio } from "../media";
import { notify } from "../ui";
import { t } from "../i18n";
export function Voice({
  line,
  patch,
}: {
  line: Line;
  patch: (fields: Partial<Line>, undo?: string) => void;
}) {
  const [error, setError] = useState("");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const label =
    (line.speaker || t("Narration")) + " · “" + line.text.slice(0, 40) + "”";
  return (
    <details>
      <summary>
        {t("Voice acting")} · {t(line.recording || "Unrecorded")}
      </summary>
      <div className="stack">
        <div className="twins">
          <label>
            {t("Emotion")}
            <input
              value={line.emotion || ""}
              onChange={(e) => patch({ emotion: e.target.value })}
            />
          </label>
          <label>
            {t("Recording status")}
            <select
              value={line.recording || "Unrecorded"}
              onChange={(e) => patch({ recording: e.target.value })}
            >
              {statuses.map((k) => (
                <option key={k} value={k}>
                  {t(k)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          {t("Actor direction")}
          <textarea
            value={line.direction || ""}
            onChange={(e) => patch({ direction: e.target.value })}
          />
        </label>
        <small>
          {t(
            "Takes are stored with the project media. WAV, OGG and MP3 play in Godot; other formats are converted to WAV.",
          )}
        </small>
        <label>
          {t("Attach take")}
          <input
            type="file"
            accept="audio/*"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              e.target.value = "";
              if (!file.size || !file.type.startsWith("audio/")) {
                setError(t("Choose an audio file."));
                return;
              }
              try {
                // The take belongs to this line, even if the writer has
                // moved to another one while it was stored.
                const audio = await storeAudio(file, file.name);
                patch(
                  { audio, recording: "Recorded" },
                  line.audio ? t("Take replaced") : undefined,
                );
                if (mounted.current) setError("");
              } catch (err: any) {
                const problem = t(err) || t("Could not store the recording.");
                if (mounted.current) setError(problem);
                else notify(label + " · " + problem, { tone: "error" });
              }
            }}
          />
        </label>
        {error && <small role="alert">{error}</small>}
        {line.audio && (
          <div className="flow">
            <audio controls src={mediaSrc(line.audio)} />
            <button
              onClick={() =>
                patch(
                  { audio: undefined, recording: "Unrecorded" },
                  t("Take removed"),
                )
              }
            >
              {t("Remove take")}
            </button>
          </div>
        )}
      </div>
    </details>
  );
}

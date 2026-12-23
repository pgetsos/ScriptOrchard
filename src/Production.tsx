import { useState, useEffect, useEffectEvent } from "react";
import { mediaSrc, storeAudio } from "./media";
import { ask } from "./ui";
import type { Studio } from "./store";
import type { Game, Line } from "../shared/model";
import { saveTake, sheet, statuses, take } from "../shared/production";
import { Download } from "lucide-react";
import { Virtual } from "./Virtual";
import { NumberField } from "./NumberField";
import type { Edit } from "./game/edit";
import { plural, t } from "./i18n";

/** What the list can show, next to the state of a recording. */
// i18n
const views = ["All", "Missing audio", "Script changed"];
// i18n
const pending = "Translation pending";

export function Production({
  g,
  s,
  open,
  edit,
}: {
  g: Game;
  s: Studio;
  open: (l: Line) => void;
  edit: Edit;
}) {
  const [code, language] = useState(() => s.view("Production:language", "")),
    [search, find] = useState(() => s.view("Production:focus", "")),
    [status, show] = useState("All"),
    [error, fail] = useState("");
  const opened = useEffectEvent(() => {
    if (!s.view("Production:focus", "")) return;
    s.setView("Production:focus", "");
    s.setView("Production:language", "");
  });
  useEffect(() => opened(), []);
  const languages = new Set(
    g.lines
      .flatMap((l) => [
        ...Object.keys(l.translations),
        ...l.choices.flatMap((c) => Object.keys(c.translations)),
        ...Object.keys(l.takes || {}),
      ])
      .filter(Boolean),
  );
  const lines = g.lines.filter((l) => {
    const said = take(l, code);
    return (
      [l.speaker, l.entry, l.text, said.script, l.id]
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase()) &&
      (status === "All" ||
        (status === "Script changed"
          ? said.stale
          : status === "Missing audio"
            ? !said.audio
            : status === pending
              ? !!code && said.approval !== "Approved"
              : status === said.status && !said.stale))
    );
  });
  const locked = s.user.role === "viewer";
  function change(
    l: Line,
    patch: Parameters<typeof saveTake>[2],
    undo?: string,
  ) {
    const project = s.latest.current,
      live = project.game?.lines.find((n) => n.id === l.id);
    if (
      !live ||
      live.speaker !== l.speaker ||
      JSON.stringify(take(live, code)) !== JSON.stringify(take(l, code))
    )
      return fail(t("This take or line changed. Review it and try again."));
    if (
      patch.audio?.startsWith("data:") &&
      new Blob([JSON.stringify(project)]).size -
        (take(l, code).audio?.length || 0) +
        patch.audio.length >
        30 * 1024 * 1024
    )
      return fail(
        t(
          "Remove other takes or use a shorter recording to leave room for edits in this 32 MiB project.",
        ),
      );
    fail("");
    edit(
      (game) =>
        saveTake(
          game.lines.find((n) => n.id === l.id)!,
          code,
          patch,
        ),
      undo,
    );
  }
  async function attach(l: Line, file: File) {
    if (!file.size || !file.type.startsWith("audio/"))
      return fail(
        t(
          "Choose an audio file. WAV, OGG and MP3 play in Godot; other formats are converted to WAV.",
        ),
      );
    if (
      take(l, code).audio &&
      !(await ask({
        title: t("Replace this take?"),
        body: t("The current recording for this line will be replaced."),
        confirm: t("Replace take"),
        danger: true,
      }))
    )
      return;
    try {
      const audio = await storeAudio(file, file.name);
      change(l, { audio, status: "Recorded" });
    } catch (e: any) {
      fail(t(e) || t("Unable to store the recording."));
    }
  }
  return (
    <div className="stack translations production">
      <div className="flow">
        <h2 className="grow">{t("Recording queue")}</h2>
        <button
          disabled={!lines.length}
          onClick={() => {
            const a = document.createElement("a");
            a.href = URL.createObjectURL(
              new Blob([sheet(lines, code)], {
                type: "text/csv;charset=utf-8",
              }),
            );
            a.download = "recording-" + (code || "source") + ".csv";
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 1000);
          }}
        >
          <Download />
          {t("Recording sheet")}
        </button>
      </div>
      <div className="translation-controls">
        <label>
          {t("Recording language")}
          <select
            value={code}
            onChange={(e) => {
              language(e.target.value);
              show("All");
            }}
          >
            <option value="">{t("Source", {}, "language")}</option>
            {[...languages].sort().map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("Find recordings")}
          <input
            type="search"
            value={search}
            onChange={(e) => find(e.target.value)}
            placeholder={t("Speaker, key or wording")}
          />
        </label>
        <label>
          {t("Show takes")}
          <select value={status} onChange={(e) => show(e.target.value)}>
            {[...views, ...(code ? [pending] : []), ...statuses].map((k) => (
              <option key={k} value={k}>
                {t(k)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <small role="status">
        {plural(
          g.lines.length,
          { one: "{shown} of {n} line", other: "{shown} of {n} lines" },
          { shown: lines.length },
        )}{" "}
        ·{" "}
        {t(
          "Takes are included in Game JSON and backups. Add languages in Localization.",
        )}
      </small>
      {error && <p role="alert">{error}</p>}
      {!lines.length && (
        <p>
          {g.lines.length
            ? t("No matching recordings.")
            : t("Write a line in Dialogue to start recording.")}
        </p>
      )}
      <Virtual
        items={lines}
        itemKey={(l) => JSON.stringify([l.id, code])}
        label={t("Recordings")}
        estimate={260}
        gap={14}
      >
        {(l) => {
          const said = take(l, code);
          return (
            <section>
              <div className="flow">
                <strong>{l.speaker || t("Narration")}</strong>
                <small className="grow">
                  {[
                    l.entry,
                    l.emotion,
                    code ? t(said.approval) : t("Source", {}, "language"),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
                <button onClick={() => open(l)}>
                  {locked ? t("Open source") : t("Edit source")}
                </button>
              </div>
              {code && <small>{l.text}</small>}
              <p>{said.script || t("No script yet")}</p>
              {l.direction && <small>{l.direction}</small>}
              {said.stale && (
                <p role="status">
                  {t(
                    "Script changed or unverified · Check the take before delivery.",
                  )}
                </p>
              )}
              <div className="take-fields">
                <label>
                  {t("Take status")}
                  <select
                    value={said.status}
                    disabled={locked || !said.script.trim()}
                    onChange={(e) => change(l, { status: e.target.value })}
                  >
                    {statuses.map((k) => (
                      <option
                        disabled={
                          k === "Approved" && said.stale && !!said.audio
                        }
                        key={k}
                        value={k}
                      >
                        {t(k)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("Seconds")}
                  <NumberField
                    optional
                    step="0.1"
                    min={0}
                    max={600}
                    disabled={locked}
                    value={said.seconds}
                    onChange={(seconds) => change(l, { seconds })}
                  />
                </label>
                <label>
                  {t("Attach take")}
                  <input
                    type="file"
                    disabled={locked || !said.script.trim()}
                    accept="audio/*"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) attach(l, file);
                    }}
                  />
                </label>
              </div>
              {said.audio && (
                <div className="flow">
                  <audio
                    controls
                    preload="metadata"
                    src={mediaSrc(said.audio)}
                  />
                  <button
                    disabled={locked}
                    className="danger"
                    onClick={async () => {
                      if (
                        await ask({
                          title: t("Remove this recording?"),
                          body: t(
                            "The audio for this take is deleted from the project.",
                          ),
                          confirm: t("Remove take"),
                          danger: true,
                        })
                      )
                        change(
                          l,
                          { audio: undefined, status: "Unrecorded" },
                          t("Take removed"),
                        );
                    }}
                  >
                    {t("Remove take")}
                  </button>
                </div>
              )}
            </section>
          );
        }}
      </Virtual>
    </div>
  );
}

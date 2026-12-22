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
    const t = take(l, code);
    return (
      [l.speaker, l.entry, l.text, t.script, l.id]
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase()) &&
      (status === "All" ||
        (status === "Script changed"
          ? t.stale
          : status === "Missing audio"
            ? !t.audio
            : status === "Translation pending"
              ? !!code && t.approval !== "Approved"
              : status === t.status && !t.stale))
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
      return fail("This take or line changed. Review it and try again.");
    if (
      patch.audio?.startsWith("data:") &&
      new Blob([JSON.stringify(project)]).size -
        (take(l, code).audio?.length || 0) +
        patch.audio.length >
        30 * 1024 * 1024
    )
      return fail(
        "Remove other takes or use a shorter recording to leave room for edits in this 32 MiB project.",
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
        "Choose an audio file. WAV, OGG and MP3 play in Godot; other formats are converted to WAV.",
      );
    if (
      take(l, code).audio &&
      !(await ask({
        title: "Replace this take?",
        body: "The current recording for this line will be replaced.",
        confirm: "Replace take",
        danger: true,
      }))
    )
      return;
    try {
      const audio = await storeAudio(file, file.name);
      change(l, { audio, status: "Recorded" });
    } catch (e: any) {
      fail(e.message || "Unable to store the recording.");
    }
  }
  return (
    <div className="stack translations production">
      <div className="flow">
        <h2 className="grow">Recording queue</h2>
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
          Recording sheet
        </button>
      </div>
      <div className="translation-controls">
        <label>
          Recording language
          <select
            value={code}
            onChange={(e) => {
              language(e.target.value);
              show("All");
            }}
          >
            <option value="">Source</option>
            {[...languages].sort().map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <label>
          Find recordings
          <input
            type="search"
            value={search}
            onChange={(e) => find(e.target.value)}
            placeholder="Speaker, key or wording"
          />
        </label>
        <label>
          Show takes
          <select value={status} onChange={(e) => show(e.target.value)}>
            {[
              "All",
              "Missing audio",
              "Script changed",
              ...(code ? ["Translation pending"] : []),
              ...statuses,
            ].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
      </div>
      <small role="status">
        {lines.length} of {g.lines.length} lines · Takes are included in Game
        JSON and backups. Add languages in Localization.
      </small>
      {error && <p role="alert">{error}</p>}
      {!lines.length && (
        <p>
          {g.lines.length
            ? "No matching recordings."
            : "Write a line in Dialogue to start recording."}
        </p>
      )}
      <Virtual
        items={lines}
        itemKey={(l) => JSON.stringify([l.id, code])}
        label="Recordings"
        estimate={260}
        gap={14}
      >
        {(l) => {
          const t = take(l, code);
          return (
            <section>
              <div className="flow">
                <strong>{l.speaker || "Narration"}</strong>
                <small className="grow">
                  {[l.entry, l.emotion, t.approval].filter(Boolean).join(" · ")}
                </small>
                <button onClick={() => open(l)}>
                  {locked ? "Open source" : "Edit source"}
                </button>
              </div>
              {code && <small>{l.text}</small>}
              <p>{t.script || "No script yet"}</p>
              {l.direction && <small>{l.direction}</small>}
              {t.stale && (
                <p role="status">
                  Script changed or unverified · Check the take before delivery.
                </p>
              )}
              <div className="take-fields">
                <label>
                  Take status
                  <select
                    value={t.status}
                    disabled={locked || !t.script.trim()}
                    onChange={(e) => change(l, { status: e.target.value })}
                  >
                    {statuses.map((k) => (
                      <option
                        disabled={k === "Approved" && t.stale && !!t.audio}
                        key={k}
                      >
                        {k}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Seconds
                  <NumberField
                    optional
                    step="0.1"
                    min={0}
                    max={600}
                    disabled={locked}
                    value={t.seconds}
                    onChange={(seconds) => change(l, { seconds })}
                  />
                </label>
                <label>
                  Attach take
                  <input
                    type="file"
                    disabled={locked || !t.script.trim()}
                    accept="audio/*"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) attach(l, file);
                    }}
                  />
                </label>
              </div>
              {t.audio && (
                <div className="flow">
                  <audio controls preload="metadata" src={mediaSrc(t.audio)} />
                  <button
                    disabled={locked}
                    className="danger"
                    onClick={async () => {
                      if (
                        await ask({
                          title: "Remove this recording?",
                          body: "The audio for this take is deleted from the project.",
                          confirm: "Remove take",
                          danger: true,
                        })
                      )
                        change(
                          l,
                          { audio: undefined, status: "Unrecorded" },
                          "Take removed",
                        );
                    }}
                  >
                    Remove take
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

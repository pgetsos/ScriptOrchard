import { useEffect, useRef, useState } from "react";
import { GripHorizontal, Link2 } from "lucide-react";
import type { Game, Line } from "../server/model";
import { analyze } from "../server/graph";
import { book } from "./store";
type Point = { x: number; y: number };
type Props = {
  g: Game;
  edit: (change: (g: Game) => void) => void;
  first?: string;
  open?: (l: Line) => void;
  quests?: boolean;
};
export function Canvas({ g, edit, first, open, quests }: Props) {
  const { depth, issues } = analyze(g, first);
  const [link, connect] = useState<{ from: string; choice?: string }>();
  const [moving, move] = useState<{ id: string; point: Point }>();
  const drag = useRef({ x: 0, y: 0 });
  const heights = new Map<number, number>();
  const questName = (id: string) =>
    g.quests.find((q) => q.id === id)?.title || "Untitled quest";
  const items = quests
    ? g.quests.map((q, i) => ({
        id: q.id,
        label: questName(q.id),
        sub: q.objectives,
        position: q.position,
        col: i % 3,
        links: [
          ...q.dependencies.map((id) => ({
            text: "Requires " + questName(id),
            target: id,
            id,
          })),
          { text: "Add prerequisite", target: "", id: "" },
        ],
      }))
    : g.lines.map((l) => ({
        id: l.id,
        label: l.speaker || l.kind,
        sub: l.text,
        position: l.position,
        col: depth.get(l.id) ?? 0,
        links: l.choices,
      }));
  const boxes = items.map((item) => {
    const { col, id } = item,
      y = heights.get(col) ?? 24,
      h = 108 + item.links.length * 72;
    heights.set(col, y + h + 40);
    const point =
      moving?.id === id
        ? moving.point
        : item.position || { x: 24 + col * 365, y };
    return { ...item, ...point, h };
  });
  function position(id: string, point?: Point) {
    edit((g) => {
      const row = (quests ? g.quests : g.lines).find((l) => l.id === id);
      if (row) row.position = point;
    });
  }
  function finish(target: string) {
    if (!link) return;
    edit((g) => {
      if (quests) {
        const q = g.quests.find((q) => q.id === link.from);
        if (q && target && q.id !== target && !q.dependencies.includes(target))
          q.dependencies.push(target);
      } else {
        const c = g.lines
          .find((l) => l.id === link.from)
          ?.choices.find((c) => c.id === link.choice);
        if (c) c.target = target;
      }
    });
    connect(undefined);
  }
  return (
    <div className="stack">
      <div className="flow">
        <small>
          {link
            ? "Select a destination card."
            : quests
              ? "Arrows point to required quests. Select a requirement to remove it."
              : "Drag the grip to move a line. Click a response, then its destination."}
        </small>
        {link ? (
          <>
            <button onClick={() => connect(undefined)}>Cancel link</button>
            {!quests && <button onClick={() => finish("")}>End here</button>}
          </>
        ) : (
          <button
            onClick={() =>
              edit((g) =>
                (quests ? g.quests : g.lines).forEach((n) => delete n.position),
              )
            }
          >
            Reset layout
          </button>
        )}
      </div>
      <div className="scroll" style={{ maxHeight: "60vh", overflow: "auto" }}>
        <div
          className="map"
          style={{
            width: Math.max(365, ...boxes.map((b) => b.x + 325)),
            height: Math.max(220, ...boxes.map((b) => b.y + b.h + 38)),
            minWidth: "100%",
          }}
        >
          <svg>
            <defs>
              <marker
                id="tip"
                markerWidth="7"
                markerHeight="7"
                refX="6"
                refY="3"
                orient="auto"
              >
                <path d="M0,0 L6,3 L0,6" fill="var(--accent)" />
              </marker>
            </defs>
            {boxes.map((a) =>
              a.links.map((c, i) => {
                const b = boxes.find((n) => n.id === c.target);
                if (!b) return null;
                const x = a.x + 270,
                  y = a.y + 144 + i * 72,
                  z = b.y + 72;
                const path =
                  b.x > x
                    ? "C " +
                      (x + 54) +
                      " " +
                      y +
                      " " +
                      (b.x - 54) +
                      " " +
                      z +
                      " " +
                      b.x +
                      " " +
                      z
                    : "C " +
                      (x + 70) +
                      " " +
                      y +
                      " " +
                      (x + 70) +
                      " " +
                      (a.y - 15) +
                      " " +
                      x +
                      " " +
                      (a.y - 15) +
                      " H " +
                      b.x +
                      " Q " +
                      (b.x - 18) +
                      " " +
                      (a.y - 15) +
                      " " +
                      (b.x - 18) +
                      " " +
                      z +
                      " H " +
                      b.x;
                return (
                  <path
                    key={c.id}
                    d={"M " + x + " " + y + " " + path}
                    stroke="var(--accent)"
                    fill="none"
                    strokeWidth="2"
                    markerEnd="url(#tip)"
                  />
                );
              }),
            )}
          </svg>
          {boxes.map((b) => (
            <div
              key={b.id}
              className="node"
              style={{
                left: b.x,
                top: b.y,
                outline: b.id === first ? "2px solid var(--accent)" : undefined,
              }}
            >
              <button
                style={{
                  height: 36,
                  cursor: "grab",
                  touchAction: "none",
                  justifyContent: "center",
                }}
                aria-label={"Move " + b.label}
                onPointerDown={(e) => {
                  drag.current = { x: e.clientX - b.x, y: e.clientY - b.y };
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => {
                  if (e.currentTarget.hasPointerCapture(e.pointerId))
                    move({
                      id: b.id,
                      point: {
                        x: Math.min(
                          100000,
                          Math.max(20, e.clientX - drag.current.x),
                        ),
                        y: Math.min(
                          100000,
                          Math.max(20, e.clientY - drag.current.y),
                        ),
                      },
                    });
                }}
                onPointerCancel={() => move(undefined)}
                onPointerUp={() => {
                  if (moving?.id === b.id) position(b.id, moving.point);
                  move(undefined);
                }}
                onKeyDown={(e) => {
                  if (e.key.startsWith("Arrow")) {
                    e.preventDefault();
                    position(b.id, {
                      x: Math.min(
                        100000,
                        Math.max(
                          20,
                          b.x +
                            (e.key === "ArrowLeft"
                              ? -20
                              : e.key === "ArrowRight"
                                ? 20
                                : 0),
                        ),
                      ),
                      y: Math.min(
                        100000,
                        Math.max(
                          20,
                          b.y +
                            (e.key === "ArrowUp"
                              ? -20
                              : e.key === "ArrowDown"
                                ? 20
                                : 0),
                        ),
                      ),
                    });
                  }
                }}
              >
                <GripHorizontal />
              </button>
              <button
                disabled={quests && (!link || link.from === b.id)}
                onClick={() =>
                  link
                    ? finish(b.id)
                    : open?.(g.lines.find((l) => l.id === b.id)!)
                }
              >
                <span>
                  <strong>{b.label}</strong>
                  <small>{b.sub}</small>
                </span>
                {link && <Link2 />}
              </button>
              {b.links.map((c) => (
                <button
                  key={c.id}
                  aria-pressed={link?.from === b.id && link?.choice === c.id}
                  onClick={() => {
                    if (quests && c.id)
                      edit((g) => {
                        const q = g.quests.find((q) => q.id === b.id)!;
                        q.dependencies = q.dependencies.filter(
                          (id) => id !== c.id,
                        );
                      });
                    else connect({ from: b.id, choice: c.id });
                  }}
                >
                  <span>
                    {c.text || "Continue"}
                    {!quests && (
                      <small>
                        {c.target
                          ? boxes.find((n) => n.id === c.target)?.label ||
                            "Missing"
                          : "End"}
                      </small>
                    )}
                  </span>
                  <Link2 />
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
      {!quests && (
        <details open={issues.length > 0}>
          <summary>Branch checks · {issues.length}</summary>
          <small>
            These checks follow links from the selected start and flag
            conflicting ranges. A loop can be intentional.
          </small>
          {issues.map((x) => (
            <p key={x}>{x}</p>
          ))}
        </details>
      )}
    </div>
  );
}
export function Voice({
  line,
  patch,
}: {
  line: Line;
  patch: (fields: Partial<Line>) => void;
}) {
  const [error, setError] = useState("");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return (
    <details>
      <summary>Voice acting · {line.recording || "Unrecorded"}</summary>
      <div className="stack">
        <div className="twins">
          <label>
            Emotion
            <input
              value={line.emotion || ""}
              onChange={(e) => patch({ emotion: e.target.value })}
            />
          </label>
          <label>
            Recording status
            <select
              value={line.recording || "Unrecorded"}
              onChange={(e) => patch({ recording: e.target.value })}
            >
              {[
                "Unrecorded",
                "Scheduled",
                "Recorded",
                "Retake",
                "Approved",
              ].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
        </div>
        <label>
          Actor direction
          <textarea
            value={line.direction || ""}
            onChange={(e) => patch({ direction: e.target.value })}
          />
        </label>
        <small>
          Takes are embedded in project backups and game JSON. Each project has
          a 32 MiB save limit.
        </small>
        <label>
          Attach take (2 MiB maximum)
          <input
            type="file"
            accept="audio/wav,audio/mpeg,audio/ogg,audio/webm,audio/mp4"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              e.target.value = "";
              if (
                !file.size ||
                file.size > 2097152 ||
                !/^audio\/(wav|x-wav|mpeg|ogg|webm|mp4)$/.test(file.type)
              ) {
                setError(
                  "Use a WAV, MP3, OGG, WebM or MP4 audio file up to 2 MiB.",
                );
                return;
              }
              const reader = new FileReader();
              reader.onerror = () => setError("Could not read the file.");
              reader.onload = () => {
                if (mounted.current) {
                  patch({
                    audio: String(reader.result),
                    recording: "Recorded",
                  });
                  setError("");
                }
              };
              reader.readAsDataURL(file);
            }}
          />
        </label>
        {error && <small role="alert">{error}</small>}
        {line.audio && (
          <div className="flow">
            <audio controls src={line.audio} />
            <button
              onClick={() =>
                patch({ audio: undefined, recording: "Unrecorded" })
              }
            >
              Remove take
            </button>
          </div>
        )}
      </div>
    </details>
  );
}
type Coverage = { seen: string[]; paths: string[][] };
export function useCoverage(g: Game, first: string) {
  const key = "play:" + book;
  const [data, setData] = useState<Coverage>(() => {
    try {
      return (
        JSON.parse(localStorage.getItem(key) || "null") || {
          seen: [],
          paths: [],
        }
      );
    } catch {
      return { seen: [], paths: [] };
    }
  });
  const path = useRef([first]);
  function record(ids: string[], reset = false) {
    path.current = ids;
    const at = g.lines.find((l) => l.id === ids.at(-1)),
      end = !at?.choices.length;
    setData((prev) => {
      const paths = reset ? [] : prev.paths;
      return {
        seen: [...new Set([...(reset ? [] : prev.seen), ...ids])],
        paths:
          end && !paths.some((p) => p.join("/") === ids.join("/"))
            ? [...paths, ids].slice(-200)
            : paths,
      };
    });
  }
  useEffect(() => record([first]), [first]);
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(data));
    } catch {}
  }, [data]);
  const choices = g.lines.flatMap((l) => l.choices),
    ends = [
      ...choices.filter((c) => !c.target),
      ...g.lines.filter((l) => !l.choices.length),
    ];
  const count = (nodes: { id: string }[]) =>
    nodes.filter((l) => data.seen.includes(l.id)).length + " / " + nodes.length;
  const all = [...g.lines, ...choices],
    lookup = new Map(all.map((l) => [l.id, l.text || "Continue"]));
  const report = (
    <details open>
      <summary>Coverage · {data.paths.length} completed paths</summary>
      <p>
        {count(g.lines)} lines · {count(choices)} choices · {count(ends)}{" "}
        endings
      </p>
      <details>
        <summary>Untested lines and choices</summary>
        {all
          .filter((l) => !data.seen.includes(l.id))
          .map((l) => (
            <p key={l.id}>{lookup.get(l.id)}</p>
          ))}
      </details>
      <details>
        <summary>Recent paths</summary>
        {data.paths.map((p, i) => (
          <p key={i}>
            {p.map((id) => lookup.get(id) || "Removed").join(" → ")}
          </p>
        ))}
      </details>
      <button onClick={() => record(path.current, true)}>
        Clear earlier runs
      </button>
    </details>
  );
  return {
    report,
    restart: () => record([first]),
    step: (choice: string, target: string) =>
      record([...path.current, choice, ...(target ? [target] : [])]),
  };
}

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, GripHorizontal, Link2 } from "lucide-react";
import { id as newId, type Entry, type Game, type Line } from "../server/model";
import { analyze } from "../server/graph";
import { book, type Studio } from "./store";
import { notify } from "./ui";
type Point = { x: number; y: number };
type Props = {
  g: Game;
  edit: (change: (g: Game) => void) => void;
  first?: string;
  open?: (l: Line) => void;
  quests?: boolean;
};
type Item = {
  id: string;
  label: string;
  sub: string;
  position?: Point;
  links: { id: string; text: string; target: string }[];
};
// Card geometry, matching .node in studio.css: a grip row, a title row and
// one row per outgoing link.
const CARD = 270,
  GRIP = 36,
  ROW = 72,
  GAP_X = 130,
  GAP_Y = 40,
  PAD = 40,
  LIMIT = 100000,
  ZOOM_MIN = 0.25,
  ZOOM_MAX = 2;
const clamp = (n: number, low: number, high: number) =>
  Math.min(high, Math.max(low, n));
const cardHeight = (links: number) => GRIP + ROW + links * ROW;

/**
 * Left-to-right layered layout. The BFS depth from the start picks the
 * column; cards in a column stack downwards, level with their parent when
 * there is room. Anything the start cannot reach begins in a trailing column,
 * one group below the other, so separate conversations never mix with the
 * reachable graph.
 */
function layered(items: Item[], starts: string[]) {
  const byId = new Map(items.map((n) => [n.id, n]));
  const placed = new Map<string, Point>();
  const free: number[] = [];
  function band(roots: string[], column: number, top: number) {
    const queued = new Set<string>();
    const queue: { id: string; column: number; level: number }[] = [];
    for (const id of roots)
      if (byId.has(id) && !placed.has(id) && !queued.has(id)) {
        queued.add(id);
        queue.push({ id, column, level: top });
      }
    for (const step of queue) {
      const item = byId.get(step.id)!;
      const y = Math.max(free[step.column] ?? top, step.level);
      placed.set(step.id, {
        x: clamp(PAD + step.column * (CARD + GAP_X), 0, LIMIT),
        y: clamp(y, 0, LIMIT),
      });
      free[step.column] = y + cardHeight(item.links.length) + GAP_Y;
      for (const { target } of item.links)
        if (
          target &&
          byId.has(target) &&
          !placed.has(target) &&
          !queued.has(target)
        ) {
          queued.add(target);
          queue.push({ id: target, column: step.column + 1, level: y });
        }
    }
  }
  band(starts, 0, PAD);
  const trailing = free.length;
  const bottom = () => Math.max(PAD, ...free.slice(trailing).filter(Boolean));
  const pending = items.filter((n) => !placed.has(n.id));
  const pointed = new Set(pending.flatMap((n) => n.links.map((l) => l.target)));
  // Start each remaining group at a card nothing else unplaced points to,
  // then sweep up pure cycles.
  for (const n of pending)
    if (!pointed.has(n.id)) band([n.id], trailing, bottom());
  for (const n of pending)
    if (!placed.has(n.id)) band([n.id], trailing, bottom());
  return placed;
}

/** Edge path from a link row on a's right side to b's left side. */
function route(
  a: { x: number; y: number },
  row: number,
  b: { x: number; y: number },
) {
  const x1 = a.x + CARD,
    y1 = a.y + GRIP + ROW + row * ROW + ROW / 2,
    x2 = b.x,
    y2 = b.y + GRIP + ROW / 2;
  if (x2 - x1 >= 40) {
    const dx = Math.max(40, (x2 - x1) / 2);
    return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
  }
  // Backward, same-column and self links arc over the top of both cards.
  const top = Math.max(6, Math.min(a.y, b.y) - 26),
    r = 46;
  return (
    `M ${x1} ${y1} C ${x1 + r} ${y1}, ${x1 + r} ${top}, ${x1} ${top}` +
    ` L ${x2} ${top} C ${x2 - r} ${top}, ${x2 - r} ${y2}, ${x2} ${y2}`
  );
}

export function Canvas({ g, edit, first, open, quests }: Props) {
  const { issues } = analyze(g, first);
  const [link, connect] = useState<{ from: string; choice?: string }>();
  const [moving, move] = useState<{ id: string; point: Point }>();
  const drag = useRef({ x: 0, y: 0, left: 0, top: 0 });
  const [zoom, setZoom] = useState(1),
    [room, setRoom] = useState(0);
  const viewport = useRef<HTMLDivElement>(null);
  const scale = useRef(zoom);
  scale.current = zoom;
  // Keeps the point under the cursor (or the view centre) still while zooming.
  const anchor = useRef<
    { ox: number; oy: number; cx: number; cy: number } | undefined
  >(undefined);
  function zoomTo(next: number, at?: { clientX: number; clientY: number }) {
    const el = viewport.current;
    const z = clamp(next, ZOOM_MIN, ZOOM_MAX);
    if (!el || z === scale.current) return;
    const rect = el.getBoundingClientRect();
    const ox = at ? at.clientX - rect.left : el.clientWidth / 2,
      oy = at ? at.clientY - rect.top : el.clientHeight / 2;
    anchor.current = {
      ox,
      oy,
      cx: (el.scrollLeft + ox) / scale.current,
      cy: (el.scrollTop + oy) / scale.current,
    };
    setZoom(z);
  }
  useLayoutEffect(() => {
    const el = viewport.current,
      a = anchor.current;
    anchor.current = undefined;
    if (!el || !a) return;
    el.scrollLeft = a.cx * zoom - a.ox;
    el.scrollTop = a.cy * zoom - a.oy;
  }, [zoom]);
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    // React's wheel handler is passive, so Ctrl/⌘ + wheel needs a native one
    // to stop the browser zooming the whole page.
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomTo(scale.current * Math.exp(-e.deltaY * 0.0015), e);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    const size = new ResizeObserver(([entry]) =>
      setRoom(entry.contentRect.width),
    );
    size.observe(el);
    return () => {
      el.removeEventListener("wheel", wheel);
      size.disconnect();
    };
  }, []);
  const questName = (id: string) =>
    g.quests.find((q) => q.id === id)?.title || "Untitled quest";
  const items: Item[] = quests
    ? g.quests.map((q) => ({
        id: q.id,
        label: questName(q.id),
        sub: q.objectives,
        position: q.position,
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
        links: l.choices,
      }));
  // Quests flow from the ones nothing requires towards their prerequisites.
  const starts = quests
    ? g.quests
        .filter((q) => !g.quests.some((x) => x.dependencies.includes(q.id)))
        .map((q) => q.id)
    : [first || g.lines[0]?.id || ""];
  const auto = layered(items, starts);
  const boxes = items.map((item) => {
    const point =
      moving?.id === item.id
        ? moving.point
        : item.position || auto.get(item.id) || { x: PAD, y: PAD };
    return { ...item, ...point, h: cardHeight(item.links.length) };
  });
  const width = Math.max(
      CARD + 2 * PAD,
      room / zoom,
      ...boxes.map((b) => b.x + CARD + 60),
    ),
    height = Math.max(220, ...boxes.map((b) => b.y + b.h + PAD));
  function fit() {
    const el = viewport.current;
    if (!el) return;
    const tall =
      parseFloat(getComputedStyle(el).maxHeight) || el.clientHeight || height;
    const content = Math.max(
      CARD + 2 * PAD,
      ...boxes.map((b) => b.x + CARD + 60),
    );
    const z = clamp(
      Math.min(el.clientWidth / content, tall / height, 1),
      ZOOM_MIN,
      ZOOM_MAX,
    );
    if (z === zoom) return el.scrollTo(0, 0);
    anchor.current = { ox: 0, oy: 0, cx: 0, cy: 0 };
    setZoom(z);
  }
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
  const nudge = (b: Point, dx: number, dy: number) => ({
    x: clamp(b.x + dx, 20, LIMIT),
    y: clamp(b.y + dy, 20, LIMIT),
  });
  return (
    <div className="stack flow-canvas">
      <div className="flow">
        <small className="grow">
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
            title="Arrange cards left to right from the start"
            onClick={() =>
              edit((g) =>
                (quests ? g.quests : g.lines).forEach((n) => delete n.position),
              )
            }
          >
            Reset layout
          </button>
        )}
        <div className="flow zoom-controls" role="group" aria-label="Zoom">
          <button
            className="icon"
            aria-label="Zoom out"
            title="Zoom out (Ctrl + wheel)"
            disabled={zoom <= ZOOM_MIN}
            onClick={() => zoomTo(zoom / 1.25)}
          >
            −
          </button>
          <output aria-label="Zoom level">{Math.round(zoom * 100)}%</output>
          <button
            className="icon"
            aria-label="Zoom in"
            title="Zoom in (Ctrl + wheel)"
            disabled={zoom >= ZOOM_MAX}
            onClick={() => zoomTo(zoom * 1.25)}
          >
            +
          </button>
          <button title="Fit the whole chart in view" onClick={fit}>
            Fit
          </button>
        </div>
      </div>
      <div className="scroll flow-viewport" ref={viewport}>
        <div
          className="flow-stage"
          style={{ width: width * zoom, height: height * zoom }}
        >
          <div
            className="map"
            style={{ width, height, transform: `scale(${zoom})` }}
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
                  return (
                    <path
                      key={c.id}
                      d={route(a, i, b)}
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
                data-start={b.id === first || undefined}
                style={{ left: b.x, top: b.y }}
              >
                <button
                  style={{
                    height: GRIP,
                    cursor: "grab",
                    touchAction: "none",
                    justifyContent: "center",
                  }}
                  aria-label={"Move " + b.label}
                  onPointerDown={(e) => {
                    drag.current = {
                      x: e.clientX,
                      y: e.clientY,
                      left: b.x,
                      top: b.y,
                    };
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  onPointerMove={(e) => {
                    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                    const d = drag.current;
                    // Pointer deltas are in screen pixels; cards live in
                    // unscaled chart units.
                    move({
                      id: b.id,
                      point: nudge(
                        { x: d.left, y: d.top },
                        (e.clientX - d.x) / zoom,
                        (e.clientY - d.y) / zoom,
                      ),
                    });
                  }}
                  onPointerCancel={() => move(undefined)}
                  onPointerUp={() => {
                    if (moving?.id === b.id) position(b.id, moving.point);
                    move(undefined);
                  }}
                  onKeyDown={(e) => {
                    if (!e.key.startsWith("Arrow")) return;
                    e.preventDefault();
                    const step: Record<string, [number, number]> = {
                      ArrowLeft: [-20, 0],
                      ArrowRight: [20, 0],
                      ArrowUp: [0, -20],
                      ArrowDown: [0, 20],
                    };
                    const [dx, dy] = step[e.key] ?? [0, 0];
                    position(b.id, nudge(b, dx, dy));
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
      </div>
      {!quests && (
        <details open={issues.length > 0}>
          <summary>Branch checks · {issues.length}</summary>
          <small>
            These checks follow links from the start line chosen above and flag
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
const isCharacter = (e: Entry) => /^characters?$/i.test(e.category.trim());
/**
 * The Codex entry a speaker name refers to, characters first. Typing links
 * only an exact title so the field never rewrites text mid-word; leaving the
 * field also accepts aliases and any letter case.
 */
function castMember(entries: Entry[], name: string, loose: boolean) {
  const key = loose ? name.trim().toLowerCase() : name;
  if (!key.trim()) return;
  const same = (t: string) =>
    loose ? t.trim().toLowerCase() === key : t === key;
  const hits = entries.filter((e) =>
    (loose ? [e.title, ...e.aliases] : [e.title]).some(same),
  );
  return hits.find(isCharacter) || hits[0];
}
/**
 * Speaker combobox: type any name or pick a Codex character. A name that
 * matches a Codex entry links line.character to it.
 */
export function Speaker({
  s,
  line,
  patch,
  id,
  label,
  hideLabel,
  offerCodex,
}: {
  s: Studio;
  line: Line;
  patch: (fields: Partial<Line>) => void;
  /** The input's id; focus code targets it. */
  id: string;
  label: string;
  /** Use label as the input's accessible name instead of a visible label. */
  hideLabel?: boolean;
  /** Offer to add an unknown speaker to the Codex as a character. */
  offerCodex?: boolean;
}) {
  const [show, set] = useState(false),
    [query, search] = useState(""),
    [index, select] = useState(0);
  const list = id + "-cast",
    option = (i: number) => id + "-cast-" + i;
  const options = s.p.entries
    .filter(
      (e) =>
        isCharacter(e) &&
        e.title.trim() &&
        [e.title, ...e.aliases].some((t) =>
          t.toLowerCase().includes(query.trim().toLowerCase()),
        ),
    )
    .sort((a, b) => a.title.localeCompare(b.title));
  const name = line.speaker.trim();
  const unknown =
    !!offerCodex &&
    s.user.role !== "viewer" &&
    !!name &&
    name.toLowerCase() !== "narration" &&
    !castMember(s.p.entries, name, true);
  function choose(i: number) {
    if (options[i])
      patch({ speaker: options[i].title, character: options[i].id });
    set(false);
  }
  function settle() {
    if (
      s.user.role === "viewer" ||
      (line.character && s.p.entries.some((e) => e.id === line.character))
    )
      return;
    const match = castMember(s.p.entries, line.speaker, true);
    if (match) patch({ speaker: match.title, character: match.id });
  }
  function addToCodex() {
    const entry: Entry = {
      id: newId(),
      title: name,
      category: "Characters",
      tags: [],
      aliases: [],
      body: "",
      always: false,
      manual: false,
    };
    s.update((p) => {
      p.entries.push(entry);
      const live = p.game?.lines.find((l) => l.id === line.id);
      if (live) {
        live.speaker = name;
        live.character = entry.id;
      }
    });
    set(false);
    notify("Added " + name + " to Codex");
  }
  return (
    <div
      className="speaker-field"
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget)) return;
        set(false);
        settle();
      }}
    >
      {!hideLabel && <label htmlFor={id}>{label}</label>}
      <div>
        <input
          id={id}
          aria-label={hideLabel ? label : undefined}
          role="combobox"
          aria-controls={show ? list : undefined}
          aria-expanded={show}
          aria-autocomplete="list"
          aria-activedescendant={
            show && options[index] ? option(index) : undefined
          }
          autoComplete="off"
          placeholder={hideLabel ? "Narration" : "Choose or type a name"}
          value={line.speaker}
          onFocus={() => {
            search("");
            select(0);
            set(true);
          }}
          onClick={() => set(true)}
          onChange={(e) => {
            select(0);
            search(e.target.value);
            patch({
              speaker: e.target.value,
              character: castMember(s.p.entries, e.target.value, false)?.id,
            });
            set(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              set(false);
              e.stopPropagation();
            }
            if (e.key === "Enter" && show && options[index]) {
              e.preventDefault();
              choose(index);
            }
            if (["ArrowDown", "ArrowUp"].includes(e.key) && options.length) {
              e.preventDefault();
              const n = show
                ? (index + (e.key === "ArrowDown" ? 1 : -1) + options.length) %
                  options.length
                : 0;
              set(true);
              select(n);
              requestAnimationFrame(() =>
                document
                  .getElementById(option(n))
                  ?.scrollIntoView({ block: "nearest" }),
              );
            }
          }}
        />
        <button
          type="button"
          aria-label={
            hideLabel
              ? "Choose a Codex character for " + label.toLowerCase()
              : "Choose from Codex characters"
          }
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            search("");
            select(0);
            set(!show);
          }}
        >
          <ChevronDown />
        </button>
        {show && (
          <div
            className="cast-picker"
            id={list}
            role="listbox"
            aria-label="Codex characters"
          >
            {options.map((entry, i) => (
              <button
                type="button"
                role="option"
                key={entry.id}
                id={option(i)}
                aria-selected={index === i}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(i)}
              >
                {entry.portrait && (
                  <img alt="" className="thumb" src={entry.portrait} />
                )}
                {entry.title}
              </button>
            ))}
            {!options.length && (
              <small>
                No matching characters. You can type any speaker name.
              </small>
            )}
          </div>
        )}
      </div>
      {unknown && (
        <button
          type="button"
          className="secondary speaker-add"
          onClick={addToCodex}
        >
          Add “{name}” to Codex
        </button>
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

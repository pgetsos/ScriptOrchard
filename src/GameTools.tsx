import { mediaSrc, storeAudio } from "./media";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  useEffectEvent,
} from "react";
import {
  ChevronDown,
  GripHorizontal,
  Link2,
  Maximize,
  Minimize,
  Pencil,
  Copy,
  FoldHorizontal,
  UnfoldHorizontal,
  CornerDownRight,
} from "lucide-react";
import {
  id as newId,
  type Entry,
  type Game,
  type Line,
  type Project,
} from "../shared/model";
import { characterCategory, characterTest } from "../shared/categories";
import { analyze } from "../shared/graph";
import { book, type Studio } from "./store";
import { notify } from "./ui";
import {
  CARD,
  GRIP,
  ROW,
  PAD,
  clamp,
  connectTo,
  duplicateLines,
  foldedIds,
  layout,
  shift,
  trace,
  walk,
  type Box,
  type Item,
  type Link,
  type Point,
} from "./chart";
import "./canvas.css";
type Props = {
  g: Game;
  edit: (change: (g: Game) => void) => void;
  first?: string;
  open?: (l: Line) => void;
  quests?: boolean;
  readOnly?: boolean;
  current?: string;
  path?: string[];
  pathChoices?: string[];
};
const ZOOM_MIN = 0.05,
  ZOOM_MAX = 2;
type Drag = { x: number; y: number; boxes: Box[] };
type Wire = { start: Point; end: Point; target?: string; link: Link };
const edgeKey = (from: string, to: string) => JSON.stringify([from, to]);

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

export function Canvas({
  g,
  edit,
  first,
  open,
  quests,
  readOnly = false,
  current,
  path = [],
  pathChoices = [],
}: Props) {
  const [link, connect] = useState<Link>();
  const [wire, draw] = useState<Wire>();
  const [moving, move] = useState<Map<string, Point>>();
  const drag = useRef<Drag | undefined>(undefined);
  const pan = useRef<{ x: number; y: number } | undefined>(undefined);
  const [editing, scribe] = useState<string>();
  const [active, focus] = useState(current || first || "");
  const [picked, pick] = useState<string[]>([]);
  const [folds, fold] = useState(new Set<string>());
  const [full, expand] = useState(false);
  const [showMap, toggleMap] = useState(true);
  const [scroll, scrollTo] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const chart = useRef<HTMLDivElement>(null);
  const nodes = useRef(new Map<string, HTMLDivElement>());
  const [heightAvailable, resize] = useState(500);
  const skipClick = useRef(false);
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
      setRoom({ w: entry.contentRect.width, h: entry.contentRect.height }),
    );
    size.observe(el);
    return () => {
      el.removeEventListener("wheel", wheel);
      size.disconnect();
    };
  }, []);

  useLayoutEffect(() => {
    function measure() {
      if (!viewport.current || full) return;
      resize(
        Math.max(
          310,
          innerHeight - viewport.current.getBoundingClientRect().top - 50,
        ),
      );
    }
    const observer = new ResizeObserver(measure);
    const toolbar = chart.current?.querySelector(".chart-tools");
    if (toolbar) observer.observe(toolbar);
    measure();
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [full]);
  useEffect(() => {
    if (!full) return;
    const previouslyFocused = document.activeElement;
    const container = chart.current!;
    const siblings: HTMLElement[] = [];
    for (
      let child: HTMLElement | null = container;
      child?.parentElement && child !== document.body;
      child = child.parentElement
    ) {
      for (const sibling of child.parentElement.children)
        if (
          sibling instanceof HTMLElement &&
          sibling !== child &&
          !sibling.inert &&
          !sibling.matches(".toasts,dialog,[role=status]")
        ) {
          sibling.inert = true;
          siblings.push(sibling);
        }
    }
    function exit(e: KeyboardEvent) {
      if (e.key === "Escape" && !e.defaultPrevented) expand(false);
    }
    window.addEventListener("keydown", exit);
    return () => {
      siblings.forEach((s) => (s.inert = false));
      window.removeEventListener("keydown", exit);
      if (
        previouslyFocused instanceof HTMLElement &&
        previouslyFocused.isConnected
      )
        previouslyFocused.focus({ preventScroll: true });
    };
  }, [full]);
  const { depth, issues } = useMemo(() => analyze(g, first), [g, first]);
  const lines = useMemo(
    () => new Map(g.lines.map((l) => [l.id, l])),
    [g.lines],
  );
  const { items, starts } = useMemo(() => {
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

    return { items, starts };
  }, [g.lines, g.quests, first, quests]);
  const { parents, children } = useMemo(() => trace(items), [items]);
  const all = useMemo(() => new Map(items.map((n) => [n.id, n])), [items]);
  const hidden = useMemo(
    () => foldedIds(items, starts, folds),
    [items, starts, folds],
  );
  const visible = useMemo(
    () =>
      layout(
        items.filter((n) => !hidden.has(n.id)),
        starts,
      ),
    [items, hidden, starts],
  );
  const boxes = moving
    ? visible.map((b) => ({ ...b, ...moving.get(b.id) }))
    : visible;
  const byId = new Map(boxes.map((b) => [b.id, b]));
  const selected = boxes.filter((b) => picked.includes(b.id));
  const cursor = byId.get(active) ?? boxes[0];
  const before = useMemo(
    () => walk(parents, [cursor?.id ?? ""]),
    [parents, cursor?.id],
  );
  const after = useMemo(
    () => walk(children, [cursor?.id ?? ""]),
    [children, cursor?.id],
  );
  const played = new Set(path);
  const playedEdges = new Set(
    path.slice(1).map((id, i) => edgeKey(path[i], id)),
  );
  const playedChoices = new Set(pathChoices);
  const width = Math.max(CARD + PAD * 2, ...boxes.map((b) => b.x + CARD + 60));
  const height = Math.max(220, ...boxes.map((b) => b.y + b.h + PAD));
  const overflow = width * zoom > room.w + 1 || height * zoom > room.h + 1;
  const showBroken = (b: Item) =>
    b.links.some((c) => c.target && !all.has(c.target));
  const broken = items.filter(showBroken);
  function fit() {
    const el = viewport.current;
    if (!el) return;
    const next = clamp(
      Math.min(el.clientWidth / width, el.clientHeight / height, 1),
      ZOOM_MIN,
      ZOOM_MAX,
    );
    if (next === zoom) return el.scrollTo(0, 0);
    anchor.current = { ox: 0, oy: 0, cx: 0, cy: 0 };
    setZoom(next);
  }
  function reveal(id: string, interact = true) {
    focus(id);
    if (hidden.has(id)) fold(new Set());
    requestAnimationFrame(() => {
      const el = nodes.current.get(id);
      el?.scrollIntoView({ block: "nearest", inline: "center" });
      if (interact)
        el?.querySelector<HTMLButtonElement>(".chart-title")?.focus({
          preventScroll: true,
        });
    });
  }
  const follow = useEffectEvent((id: string) => reveal(id, false));
  useEffect(() => {
    if (current && !quests) follow(current);
  }, [current, quests]);
  function toggle(id: string) {
    focus(id);
    pick((old) =>
      old.includes(id) ? old.filter((x) => x !== id) : [...old, id],
    );
  }
  function collapse(id: string) {
    fold((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function group(b: Box) {
    return picked.includes(b.id) ? selected : [b];
  }
  function place(points: Map<string, Point>) {
    if (readOnly || !points.size) return;
    edit((game) => {
      for (const line of quests ? game.quests : game.lines) {
        const point = points.get(line.id);
        if (point) line.position = point;
      }
    });
  }
  function duplicate() {
    if (readOnly || quests || !cursor) return;
    let ids: string[] = [];
    edit((game) => {
      ids = duplicateLines(game, selected.length ? selected : [cursor]);
    });
    if (!ids.length) return;
    pick(ids);
    reveal(ids[0]);
    notify(
      "Duplicated " + ids.length + (ids.length === 1 ? " line" : " lines"),
    );
  }
  function finish(source: Link, target: string) {
    if (readOnly) return;
    edit((game) => {
      if (!connectTo(game, source, target, quests))
        notify("Cannot connect those cards.", { tone: "error" });
    });
    connect(undefined);
    focus(target || source.from);
  }
  function wirePoint(e: ReactPointerEvent) {
    const el = viewport.current!;
    const rect = el.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left + el.scrollLeft) / zoom,
      y: (e.clientY - rect.top + el.scrollTop) / zoom,
    };
  }
  function wireTarget(e: ReactPointerEvent) {
    const card = document
      .elementFromPoint(e.clientX, e.clientY)
      ?.closest<HTMLElement>("[data-card-id]");
    return card && viewport.current?.contains(card)
      ? card.dataset.cardId
      : undefined;
  }
  function beginEdit(id: string) {
    if (readOnly || quests) return;
    focus(id);
    scribe(id);
  }
  function inspect(id: string) {
    const line = lines.get(id);
    if (line && open) {
      expand(false);
      open(line);
    }
  }
  function center(x: number, y: number) {
    const el = viewport.current;
    if (el)
      el.scrollTo(
        x * zoom - el.clientWidth / 2,
        y * zoom - el.clientHeight / 2,
      );
  }
  const peers = cursor
    ? new Set([
        ...(parents.get(cursor.id) ?? []),
        ...(children.get(cursor.id) ?? []),
      ])
    : new Set<string>();
  const markers = (b: Box) => {
    const l = lines.get(b.id);
    return [
      b.id === first && "Start",
      b.id === path.at(-1) ? "Playing" : played.has(b.id) ? "Played" : "",
      showBroken(b) && "Broken link",
      !quests && !depth.has(b.id) && "Unreachable",
      (parents.get(b.id)?.size ?? 0) > 1 && "Join",
      l?.requirements?.length ||
      l?.choices.some((c) => c.conditions.length || c.effects.length || c.quest)
        ? "Rules"
        : "",
      l?.sequence?.length || l?.trigger ? "Event" : "",
      l && l.choices.length > 1 && "Choice",
      l && !l.choices.length && "End",
      b.id !== cursor?.id && before.has(b.id) && "Incoming",
      b.id !== cursor?.id && after.has(b.id) && "Outgoing",
    ]
      .filter(Boolean)
      .join(" · ");
  };
  return (
    <div
      className="stack flow-canvas story-chart"
      ref={chart}
      data-full={full || undefined}
      onKeyDown={(e) => {
        if (e.key === "Escape" && (editing || link || picked.length)) {
          e.preventDefault();
          if (editing) {
            reveal(editing);
            scribe(undefined);
          } else if (link) connect(undefined);
          else pick([]);
        }
      }}
    >
      <div className="chart-tools">
        <div className="flow">
          {link ? (
            <>
              <button onClick={() => connect(undefined)}>Cancel link</button>
              <select
                aria-label="Connect to"
                value=""
                onChange={(e) => {
                  if (e.target.value) finish(link, e.target.value);
                }}
              >
                <option value="">Select a destination…</option>
                {items.map((n, i) => (
                  <option
                    key={n.id}
                    value={n.id}
                    disabled={quests && n.id === link.from}
                  >
                    {i + 1} · {n.label} · {n.sub.slice(0, 40)}
                  </option>
                ))}
              </select>
              {!quests && (
                <button onClick={() => finish(link, "")}>End here</button>
              )}
            </>
          ) : (
            <>
              {selected.length > 0 && (
                <button onClick={() => pick([])}>
                  Clear selection ({selected.length})
                </button>
              )}
              {!quests && !readOnly && (
                <button disabled={!cursor} onClick={duplicate}>
                  <Copy />
                  Duplicate{selected.length > 1 ? " " + selected.length : ""}
                </button>
              )}
              {folds.size > 0 && (
                <button onClick={() => fold(new Set())}>
                  Expand all ({hidden.size} hidden)
                </button>
              )}
              {!readOnly && (
                <button
                  title="Remove all pinned positions"
                  onClick={() =>
                    edit((game) =>
                      (quests ? game.quests : game.lines).forEach(
                        (n) => delete n.position,
                      ),
                    )
                  }
                >
                  Reset layout
                </button>
              )}
              {cursor?.position && !readOnly && (
                <button
                  title="Auto arrange the selected cards and keep all other pins"
                  onClick={() =>
                    edit((game) => {
                      const ids = new Set(
                        (selected.length ? selected : [cursor]).map(
                          (b) => b.id,
                        ),
                      );
                      for (const n of quests ? game.quests : game.lines)
                        if (ids.has(n.id)) delete n.position;
                    })
                  }
                >
                  Unpin
                </button>
              )}
            </>
          )}
          <div className="grow" />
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

          {overflow && (
            <button aria-pressed={showMap} onClick={() => toggleMap(!showMap)}>
              Minimap
            </button>
          )}
          <button
            title={full ? "Exit fullscreen" : "Fullscreen"}
            aria-label={full ? "Exit fullscreen" : "Fullscreen"}
            onClick={() => expand(!full)}
          >
            {full ? <Minimize /> : <Maximize />}
          </button>
        </div>
        <div className="flow chart-context">
          {cursor && (
            <strong title={markers(cursor)}>
              {cursor.label} · {markers(cursor) || "Dialogue"}
            </strong>
          )}
          {cursor && !quests && (
            <button onClick={() => inspect(cursor.id)}>Inspect line</button>
          )}
          {!!peers.size && cursor && (
            <select
              value=""
              aria-label="Follow connection"
              onChange={(e) => {
                if (e.target.value) reveal(e.target.value);
              }}
            >
              <option value="">Follow connection…</option>
              {[...peers].map((id) => (
                <option key={id} value={id}>
                  {parents.get(cursor.id)?.has(id) ? "From" : "To"} ·{" "}
                  {all.get(id)?.label} · {all.get(id)?.sub.slice(0, 52)}
                </option>
              ))}
            </select>
          )}
          {!!path.length && !quests && (
            <button onClick={() => reveal(path.at(-1)!)}>Find playhead</button>
          )}
          <small className="grow" role="status">
            {link
              ? "Choose a card or a destination."
              : quests
                ? "Arrows point to prerequisites."
                : readOnly
                  ? "Read-only view."
                  : "Drag a grip to move. Select or drag a reply to link."}
          </small>
        </div>
      </div>
      <div className="chart-frame">
        <div
          className="scroll flow-viewport"
          role="region"
          aria-label={quests ? "Quest graph" : "Conversation graph"}
          tabIndex={0}
          ref={viewport}
          style={{ height: full ? "100%" : heightAvailable }}
          onScroll={(e) =>
            scrollTo({
              x: e.currentTarget.scrollLeft,
              y: e.currentTarget.scrollTop,
            })
          }
          onPointerDown={(e) => {
            if (
              e.button !== 0 ||
              e.pointerType === "touch" ||
              (e.target as Element).closest(".node")
            )
              return;
            pan.current = {
              x: e.clientX + e.currentTarget.scrollLeft,
              y: e.clientY + e.currentTarget.scrollTop,
            };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!pan.current || !e.currentTarget.hasPointerCapture(e.pointerId))
              return;
            e.currentTarget.scrollTo(
              pan.current.x - e.clientX,
              pan.current.y - e.clientY,
            );
          }}
          onLostPointerCapture={(e) => {
            if (e.target === e.currentTarget) pan.current = undefined;
          }}
        >
          <div
            className="flow-stage"
            style={{
              width: Math.max(room.w, width * zoom),
              height: Math.max(room.h, height * zoom),
            }}
          >
            <div
              className="map"
              style={{
                width: Math.max(room.w / zoom, width),
                height: Math.max(room.h / zoom, height),
                transform: `scale(${zoom})`,
              }}
            >
              <svg aria-hidden="true">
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
                    const b = byId.get(c.target);
                    if (!b || folds.has(a.id)) return null;
                    const playedEdge = pathChoices.length
                      ? playedChoices.has(c.id)
                      : playedEdges.has(edgeKey(a.id, b.id));
                    const traced =
                      (before.has(a.id) && before.has(b.id)) ||
                      (after.has(a.id) && after.has(b.id));
                    return (
                      <path
                        key={c.id}
                        d={route(a, i, b)}
                        stroke={
                          playedEdge
                            ? "var(--series-2)"
                            : traced
                              ? "var(--accent)"
                              : "var(--dim)"
                        }
                        fill="none"
                        strokeWidth={playedEdge ? 4 : traced ? 2.5 : 1.5}
                        markerEnd="url(#tip)"
                      />
                    );
                  }),
                )}
                {wire && (
                  <line
                    x1={wire.start.x}
                    y1={wire.start.y}
                    x2={wire.end.x}
                    y2={wire.end.y}
                    stroke="var(--accent)"
                    strokeDasharray="5 6"
                    strokeWidth="3"
                  />
                )}
              </svg>
              {boxes.map((b) => {
                const muted = !before.has(b.id) && !after.has(b.id);
                const heading = markers(b);
                const item = lines.get(b.id);
                const label = b.label + " · " + (b.sub || "Untitled");
                return (
                  <div
                    key={b.id}
                    className="node"
                    data-card-id={b.id}
                    ref={(el) => {
                      if (el) nodes.current.set(b.id, el);
                      else nodes.current.delete(b.id);
                    }}
                    data-start={b.id === first || undefined}
                    data-pick={picked.includes(b.id) || undefined}
                    data-trace={
                      muted ? "other" : b.id === cursor?.id ? "active" : "path"
                    }
                    data-played={played.has(b.id) || undefined}
                    data-target={wire?.target === b.id || undefined}
                    data-alert={
                      showBroken(b) ||
                      (!quests && !depth.has(b.id)) ||
                      undefined
                    }
                    style={{ left: b.x, top: b.y }}
                    onFocus={() => focus(b.id)}
                  >
                    <button
                      className="chart-grip"
                      title={heading || "Move with arrow keys"}
                      aria-label={
                        "Move " +
                        b.label +
                        " · " +
                        (heading || (quests ? "Quest" : "Dialogue"))
                      }
                      disabled={readOnly}
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        drag.current = {
                          x: e.clientX,
                          y: e.clientY,
                          boxes: group(b),
                        };
                        e.currentTarget.setPointerCapture(e.pointerId);
                      }}
                      onPointerMove={(e) => {
                        const d = drag.current;
                        if (
                          !d ||
                          !e.currentTarget.hasPointerCapture(e.pointerId)
                        )
                          return;
                        move(
                          shift(
                            d.boxes,
                            (e.clientX - d.x) / zoom,
                            (e.clientY - d.y) / zoom,
                          ),
                        );
                      }}
                      onPointerCancel={() => {
                        move(undefined);
                        drag.current = undefined;
                      }}
                      onPointerUp={(e) => {
                        const d = drag.current;
                        if (
                          d &&
                          e.currentTarget.hasPointerCapture(e.pointerId) &&
                          (e.clientX !== d.x || e.clientY !== d.y)
                        )
                          place(
                            shift(
                              d.boxes,
                              (e.clientX - d.x) / zoom,
                              (e.clientY - d.y) / zoom,
                            ),
                          );
                        drag.current = undefined;
                        move(undefined);
                      }}
                      onKeyDown={(e) => {
                        const direction: Record<string, [number, number]> = {
                          ArrowLeft: [-1, 0],
                          ArrowRight: [1, 0],
                          ArrowUp: [0, -1],
                          ArrowDown: [0, 1],
                        };
                        if (!e.key.startsWith("Arrow")) return;
                        e.preventDefault();
                        const [dx, dy] = direction[e.key],
                          distance = e.shiftKey ? 80 : 20;
                        place(shift(group(b), dx * distance, dy * distance));
                      }}
                    >
                      <GripHorizontal />
                      <span>{heading || (quests ? "Quest" : "Dialogue")}</span>
                    </button>
                    {editing === b.id && !readOnly ? (
                      <textarea
                        autoFocus
                        aria-label={"Edit text for " + b.label}
                        value={b.sub}
                        onChange={(e) => {
                          const text = e.currentTarget.value;
                          edit((game) => {
                            const l = game.lines.find((l) => l.id === b.id);
                            if (l) l.text = text;
                          });
                        }}
                        onBlur={() => scribe(undefined)}
                        onKeyDown={(e) => {
                          if (
                            e.key === "Enter" &&
                            !e.shiftKey &&
                            !e.nativeEvent.isComposing
                          ) {
                            e.preventDefault();
                            scribe(undefined);
                            reveal(b.id);
                          }
                        }}
                      />
                    ) : (
                      <button
                        className="chart-title"
                        aria-description={
                          link ? "Connect to this destination" : undefined
                        }
                        title={label}
                        disabled={quests && link?.from === b.id}
                        onClick={(e) => {
                          if (link) finish(link, b.id);
                          else if (e.ctrlKey || e.metaKey || e.shiftKey)
                            toggle(b.id);
                          else focus(b.id);
                        }}
                        onDoubleClick={() => beginEdit(b.id)}
                        onKeyDown={(e) => {
                          if (e.key === "F2") beginEdit(b.id);
                        }}
                      >
                        <span>
                          <strong>{b.label}</strong>
                          <small>{b.sub || "Empty line"}</small>
                        </span>
                        {link && <Link2 />}
                      </button>
                    )}
                    <div className="chart-controls">
                      {!readOnly && (
                        <input
                          type="checkbox"
                          checked={picked.includes(b.id)}
                          aria-label={"Select " + label}
                          onChange={() => toggle(b.id)}
                        />
                      )}
                      {!quests && !readOnly && (
                        <button
                          title="Edit text"
                          aria-label={"Edit text for " + label}
                          onClick={() => beginEdit(b.id)}
                        >
                          <Pencil />
                        </button>
                      )}
                      {!!children.get(b.id)?.size && (
                        <button
                          title={
                            folds.has(b.id) ? "Expand branch" : "Fold branch"
                          }
                          aria-expanded={!folds.has(b.id)}
                          aria-label={
                            (folds.has(b.id) ? "Expand " : "Fold ") + label
                          }
                          onClick={() => collapse(b.id)}
                        >
                          {folds.has(b.id) ? (
                            <UnfoldHorizontal />
                          ) : (
                            <FoldHorizontal />
                          )}
                        </button>
                      )}
                    </div>
                    {b.links.map((c, i) => {
                      const source = { from: b.id, choice: c.id };
                      const target = all.get(c.target);
                      const rules = item?.choices[i];
                      const isJump =
                        target &&
                        (lines.get(c.target)?.scene !== item?.scene ||
                          (depth.get(c.target) ?? Infinity) <=
                            (depth.get(b.id) ?? -1));
                      const hint = !c.target
                        ? "End"
                        : !target
                          ? "Missing destination"
                          : (rules?.conditions.length ? "Rule · " : "") +
                            (folds.has(b.id)
                              ? "Folded · "
                              : isJump
                                ? "Jump · "
                                : "") +
                            target.label +
                            " · " +
                            target.sub;
                      return (
                        <button
                          className="chart-edge"
                          key={c.id}
                          title={hint}
                          disabled={readOnly}
                          aria-pressed={
                            link?.from === b.id && link?.choice === c.id
                          }
                          onPointerDown={(e) => {
                            if (e.button !== 0 || (quests && c.id)) return;
                            skipClick.current = false;
                            const start = wirePoint(e);
                            draw({ start, end: start, link: source });
                            e.currentTarget.setPointerCapture(e.pointerId);
                          }}
                          onPointerMove={(e) => {
                            if (
                              !wire ||
                              !e.currentTarget.hasPointerCapture(e.pointerId)
                            )
                              return;
                            draw({
                              ...wire,
                              end: wirePoint(e),
                              target: wireTarget(e),
                            });
                          }}
                          onPointerCancel={() => draw(undefined)}
                          onPointerUp={(e) => {
                            if (
                              !wire ||
                              !e.currentTarget.hasPointerCapture(e.pointerId)
                            )
                              return;
                            const end = wirePoint(e);
                            if (
                              Math.hypot(
                                wire.start.x - end.x,
                                wire.start.y - end.y,
                              ) *
                                zoom >
                              5
                            ) {
                              skipClick.current = true;
                              const target = wireTarget(e);
                              if (target) finish(wire.link, target);
                            }
                            draw(undefined);
                          }}
                          onClick={(e) => {
                            if (e.detail && skipClick.current) {
                              skipClick.current = false;
                              return;
                            }
                            if (quests && c.id)
                              edit((game) => {
                                const q = game.quests.find(
                                  (q) => q.id === b.id,
                                );
                                if (q)
                                  q.dependencies = q.dependencies.filter(
                                    (id) => id !== c.id,
                                  );
                              });
                            else if (
                              link?.choice === c.id &&
                              link.from === b.id
                            )
                              connect(undefined);
                            else connect(source);
                          }}
                        >
                          <span>
                            {c.text || "Continue"}
                            {!quests && <small>{hint}</small>}
                          </span>
                          {isJump ? <CornerDownRight /> : <Link2 />}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        {overflow && showMap && (
          <button
            className="chart-minimap"
            aria-label="Minimap, arrow keys to pan or Enter to centre selection"
            onKeyDown={(e) => {
              if (!e.key.startsWith("Arrow")) return;
              e.preventDefault();
              viewport.current?.scrollBy(
                e.key === "ArrowLeft" ? -120 : e.key === "ArrowRight" ? 120 : 0,
                e.key === "ArrowUp" ? -120 : e.key === "ArrowDown" ? 120 : 0,
              );
            }}
            onClick={(e) => {
              if (!e.detail && cursor)
                return center(cursor.x + CARD / 2, cursor.y + cursor.h / 2);
              const rect = e.currentTarget.getBoundingClientRect();
              center(
                ((e.clientX - rect.left) * width) / rect.width,
                ((e.clientY - rect.top) * height) / rect.height,
              );
            }}
          >
            <svg
              aria-hidden="true"
              viewBox={`0 0 ${width} ${height}`}
              preserveAspectRatio="none"
            >
              {boxes.map((b) => (
                <rect
                  key={b.id}
                  x={b.x}
                  y={b.y}
                  width={CARD}
                  height={b.h}
                  fill={
                    b.id === cursor?.id
                      ? "var(--accent)"
                      : played.has(b.id)
                        ? "var(--series-2)"
                        : "var(--edge)"
                  }
                />
              ))}
              <rect
                x={scroll.x / zoom}
                y={scroll.y / zoom}
                width={Math.min(width, room.w / zoom)}
                height={Math.min(height, room.h / zoom)}
                fill="var(--hover)"
                stroke="var(--ink)"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          </button>
        )}
      </div>
      {!quests && (
        <details open={issues.length + broken.length > 0}>
          <summary>Branch checks · {issues.length + broken.length}</summary>
          <small>
            Reachability starts at the selected opening. A loop can be
            intentional.
          </small>
          {broken.map((n) => (
            <button key={n.id} onClick={() => reveal(n.id)}>
              Broken link · {n.label} · {n.sub}
            </button>
          ))}
          {issues.map((x) => (
            <p key={x}>{x}</p>
          ))}
        </details>
      )}
    </div>
  );
}
/**
 * The Codex entry a speaker name refers to, characters first. Typing links
 * only an exact title so the field never rewrites text mid-word; leaving the
 * field also accepts aliases and any letter case.
 */
function castMember(p: Project, name: string, loose: boolean) {
  const key = loose ? name.trim().toLowerCase() : name;
  if (!key.trim()) return;
  const same = (t: string) =>
    loose ? t.trim().toLowerCase() === key : t === key;
  const hits = p.entries.filter((e) =>
    (loose ? [e.title, ...e.aliases] : [e.title]).some(same),
  );
  return hits.find(characterTest(p)) || hits[0];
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
  next,
  tabToNext,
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
  /** The id of the line's text field. Enter moves there. */
  next?: string;
  /** Tab also moves to the text field, e.g. between turns. */
  tabToNext?: boolean;
}) {
  // index is -1 until the writer arrows to a suggestion. Only an actively
  // highlighted suggestion replaces the typed name.
  const [show, set] = useState(false),
    [query, search] = useState(""),
    [index, select] = useState(-1);
  const list = id + "-cast",
    option = (i: number) => id + "-cast-" + i;
  const isCharacter = characterTest(s.p);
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
    !castMember(s.p, name, true);
  // Moving focus right after choosing blurs the field before it re-renders.
  // Don't let settle() relink the name that was typed before the choice.
  const chosen = useRef(false);
  function choose(i: number) {
    if (options[i]) {
      chosen.current = true;
      patch({ speaker: options[i].title, character: options[i].id });
    }
    set(false);
  }
  function proceed() {
    const field = next && document.getElementById(next);
    if (!field) return false;
    set(false);
    field.focus();
    return true;
  }
  function settle() {
    if (chosen.current) {
      chosen.current = false;
      return;
    }
    if (
      s.user.role === "viewer" ||
      (line.character && s.p.entries.some((e) => e.id === line.character))
    )
      return;
    const match = castMember(s.p, line.speaker, true);
    if (match) patch({ speaker: match.title, character: match.id });
  }
  function addToCodex() {
    const entry: Entry = {
      id: newId(),
      title: name,
      category: characterCategory(s.p),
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
          disabled={s.user.role === "viewer"}
          role="combobox"
          aria-controls={show ? list : undefined}
          aria-expanded={show}
          aria-autocomplete="list"
          aria-activedescendant={
            show && index >= 0 && options[index] ? option(index) : undefined
          }
          autoComplete="off"
          placeholder={hideLabel ? "Narration" : "Choose or type a name"}
          value={line.speaker}
          onFocus={() => {
            search("");
            select(-1);
            set(true);
          }}
          onClick={() => set(true)}
          onChange={(e) => {
            chosen.current = false;
            select(-1);
            search(e.target.value);
            patch({
              speaker: e.target.value,
              character: castMember(s.p, e.target.value, false)?.id,
            });
            set(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              set(false);
              e.stopPropagation();
            }
            const picked = show && index >= 0 && !!options[index];
            const plain =
              !e.nativeEvent.isComposing &&
              !e.ctrlKey &&
              !e.metaKey &&
              !e.altKey;
            if (e.key === "Enter" && plain) {
              // Accept the highlighted suggestion, then write the line.
              if (picked) choose(index);
              if (proceed() || picked) e.preventDefault();
            }
            if (e.key === "Tab" && !e.shiftKey && plain) {
              if (picked) choose(index);
              if (tabToNext && proceed()) e.preventDefault();
            }
            if (["ArrowDown", "ArrowUp"].includes(e.key) && options.length) {
              e.preventDefault();
              const n =
                show && index >= 0
                  ? (index +
                      (e.key === "ArrowDown" ? 1 : -1) +
                      options.length) %
                    options.length
                  : e.key === "ArrowDown"
                    ? 0
                    : options.length - 1;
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
          // Arrow keys open the same list from the field, so Tab skips this.
          tabIndex={-1}
          aria-label={
            hideLabel
              ? "Choose a Codex character for " + label.toLowerCase()
              : "Choose from Codex characters"
          }
          onMouseDown={(e) => e.preventDefault()}
          onKeyDown={(e) => {
            // Typing never lands in the speaker from here. With a text field
            // the keystroke moves there; otherwise it is ignored.
            if (e.key.length !== 1 || e.key === " " || e.ctrlKey || e.metaKey)
              return;
            const field = next && document.getElementById(next);
            if (field) field.focus();
            else e.preventDefault();
          }}
          onClick={() => {
            search("");
            select(-1);
            set(!show);
            document.getElementById(id)?.focus();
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
                tabIndex={-1}
                key={entry.id}
                id={option(i)}
                aria-selected={index === i}
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  // Selecting a turn collapses the previous one, which can
                  // move this field and open its list under the pointer. The
                  // rest of a double-click must not pick the name that lands
                  // there.
                  if (e.detail > 1) return;
                  choose(i);
                }}
              >
                {entry.portrait && (
                  <img
                    alt=""
                    className="thumb"
                    src={mediaSrc(entry.portrait)}
                  />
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
  const label =
    (line.speaker || "Narration") + " · “" + line.text.slice(0, 40) + "”";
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
          Takes are stored with the project media. WAV, OGG and MP3 play in
          Godot; other formats are converted to WAV.
        </small>
        <label>
          Attach take
          <input
            type="file"
            accept="audio/*"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              e.target.value = "";
              if (!file.size || !file.type.startsWith("audio/")) {
                setError("Choose an audio file.");
                return;
              }
              try {
                // The take belongs to this line, even if the writer has
                // moved to another one while it was stored.
                const audio = await storeAudio(file, file.name);
                patch({ audio, recording: "Recorded" });
                if (mounted.current) setError("");
              } catch (err: any) {
                const problem = err.message || "Could not store the recording.";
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
  const begin = useEffectEvent((id: string) => record([id]));
  useEffect(() => begin(first), [first]);
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(data));
    } catch {}
  }, [key, data]);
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
    record,
    restart: () => record([first]),
    step: (choice: string, target: string) =>
      record([...path.current, choice, ...(target ? [target] : [])]),
  };
}

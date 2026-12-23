import {
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  useEffectEvent,
} from "react";
import {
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
import type { Game, Line } from "../../shared/model";
import { analyze } from "../../shared/graph";
import { Picker } from "../Picker";
import { notify } from "../ui";
import { Virtual } from "../Virtual";
import {
  CARD,
  PAD,
  WHOLE,
  cardAt,
  clamp,
  connectTo,
  drawn,
  duplicateLines,
  foldedIds,
  layout,
  route,
  sameLayout,
  shift,
  trace,
  walk,
  type Box,
  type Item,
  type Link,
  type Point,
} from "../chart";
import type { Edit } from "./edit";
import "../canvas.css";
import { plural, t } from "../i18n";
type Props = {
  g: Game;
  edit: Edit;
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
type Drag = { x: number; y: number; id: string; boxes: Box[] };
type Wire = { start: Point; end: Point; target?: string; link: Link };
const none: string[] = [];
const edgeKey = (from: string, to: string) => JSON.stringify([from, to]);

const ink = {
  plain: "var(--dim)",
  traced: "var(--accent)",
  played: "var(--series-2)",
};
const wide = { plain: 1.5, traced: 2.5, played: 4 };
/** One shape with the edges of all these cards. */
const outline = (boxes: Box[]) =>
  boxes.map((b) => `M${b.x} ${b.y}h${CARD}v${b.h}h${-CARD}z`).join("");

export function Canvas({
  g,
  edit,
  first,
  open,
  quests,
  readOnly = false,
  current,
  path = none,
  pathChoices = none,
}: Props) {
  const [link, connect] = useState<Link>();
  const [wire, draw] = useState<Wire>();
  const [moving, move] = useState<Map<string, Point>>();
  const drag = useRef<Drag | undefined>(undefined);
  const pan = useRef<{ x: number; y: number } | undefined>(undefined);
  const panned = useRef(false);
  const [editing, scribe] = useState<string>();
  const [active, focus] = useState(current || first || "");
  const [picked, pick] = useState<string[]>([]);
  const [folds, fold] = useState(new Set<string>());
  const [full, expand] = useState(false);
  const [aim, setAim] = useState<{ id: string; interact: boolean }>();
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
  // The checks read the whole story, so they follow when typing pauses.
  const calm = useDeferredValue(g);
  const { depth, issues } = useMemo(
    () => analyze(calm, first ? [first] : undefined, t),
    [calm, first],
  );
  const lines = useMemo(
    () => new Map(g.lines.map((l) => [l.id, l])),
    [g.lines],
  );
  const written = useMemo(() => {
    const questName = (id: string) =>
      g.quests.find((q) => q.id === id)?.title || t("Untitled quest");
    const items: Item[] = quests
      ? g.quests.map((q) => ({
          id: q.id,
          label: questName(q.id),
          sub: q.objectives,
          position: q.position,
          links: [
            ...q.dependencies.map((id) => ({
              text: t("Requires {name}", { name: questName(id) }),
              target: id,
              id,
            })),
            { text: t("Add prerequisite"), target: "", id: "" },
          ],
        }))
      : g.lines.map((l) => ({
          id: l.id,
          label: l.speaker || t(l.kind),
          sub: l.text,
          position: l.position,
          links: l.choices,
        }));
    return items;
  }, [g.lines, g.quests, quests]);
  // Everything about places and links stays as it is while text changes.
  // Only the cards themselves show the newest text.
  const kept = useRef(written);
  if (kept.current !== written && !sameLayout(kept.current, written))
    kept.current = written;
  const items = kept.current;
  const all = useMemo(() => new Map(written.map((n) => [n.id, n])), [written]);
  const { parents, children } = useMemo(() => trace(items), [items]);
  const opening = first || items[0]?.id || "";
  // Quests flow from the ones nothing requires towards their prerequisites.
  const starts = useMemo(
    () =>
      quests
        ? items.filter((n) => !parents.get(n.id)?.size).map((n) => n.id)
        : [opening],
    [items, parents, quests, opening],
  );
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
  const boxes = useMemo(
    () =>
      moving ? visible.map((b) => ({ ...b, ...moving.get(b.id) })) : visible,
    [visible, moving],
  );
  const byId = useMemo(() => new Map(boxes.map((b) => [b.id, b])), [boxes]);
  const selected = boxes.filter((b) => picked.includes(b.id));
  const now = (b: Box): Box => ({ ...b, ...all.get(b.id) });
  const spot = byId.get(active) ?? boxes[0];
  const cursor = spot && now(spot);
  const before = useMemo(
    () => walk(parents, [cursor?.id ?? ""]),
    [parents, cursor?.id],
  );
  const after = useMemo(
    () => walk(children, [cursor?.id ?? ""]),
    [children, cursor?.id],
  );
  const { played, playedEdges, playedChoices } = useMemo(
    () => ({
      played: new Set(path),
      playedEdges: new Set(path.slice(1).map((id, i) => edgeKey(path[i], id))),
      playedChoices: new Set(pathChoices),
    }),
    [path, pathChoices],
  );
  const { width, height } = useMemo(() => {
    let width = CARD + PAD * 2,
      height = 220;
    for (const b of boxes) {
      width = Math.max(width, b.x + CARD + 60);
      height = Math.max(height, b.y + b.h + PAD);
    }
    return { width, height };
  }, [boxes]);
  const overflow = width * zoom > room.w + 1 || height * zoom > room.h + 1;
  const showBroken = (b: Item) =>
    b.links.some((c) => c.target && !all.has(c.target));
  const broken = written.filter(showBroken);
  // Everything a little beyond the edges of the window is drawn too.
  const part = {
    left: (scroll.x - 400) / zoom,
    top: (scroll.y - 400) / zoom,
    right: (scroll.x + room.w + 400) / zoom,
    bottom: (scroll.y + room.h + 400) / zoom,
  };
  const { cards, far } = drawn(boxes, part, cursor?.id, [
    editing,
    link?.from,
    wire?.link.from,
    moving && drag.current?.id,
  ]);
  const places = new Map(
    cards.length < boxes.length ? boxes.map((b, i) => [b.id, i + 1]) : [],
  );
  const arrows = useMemo(
    () =>
      boxes.flatMap((a) =>
        a.links.flatMap((c, i) => {
          const b = byId.get(c.target);
          if (!b || folds.has(a.id)) return [];
          const look = (
            pathChoices.length
              ? playedChoices.has(c.id)
              : playedEdges.has(edgeKey(a.id, b.id))
          )
            ? "played"
            : (before.has(a.id) && before.has(b.id)) ||
                (after.has(a.id) && after.has(b.id))
              ? "traced"
              : "plain";
          return [{ key: a.id + "/" + c.id, look, ...route(a, i, b) } as const];
        }),
      ),
    [
      boxes,
      byId,
      folds,
      before,
      after,
      playedChoices,
      playedEdges,
      pathChoices,
    ],
  );
  // From far away one shape stands in for all cards, and one for all arrows
  // of a kind.
  const outlines = useMemo(() => {
    if (!far) return;
    const lines = { plain: "", traced: "", played: "" };
    for (const a of arrows) lines[a.look] += a.path();
    return { cards: outline(boxes), lines };
  }, [far, boxes, arrows]);
  const miniature = useMemo(
    () => ({
      all: outline(boxes),
      played: outline(boxes.filter((b) => played.has(b.id))),
    }),
    [boxes, played],
  );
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
    setAim({ id, interact });
  }
  // The active card is always drawn. A new one can arrive a moment later.
  useLayoutEffect(() => {
    if (!aim) return;
    const el = nodes.current.get(aim.id);
    if (!el) {
      const stop = setTimeout(() => setAim(undefined), 1000);
      return () => clearTimeout(stop);
    }
    setAim(undefined);
    el.scrollIntoView({ block: "nearest", inline: "center" });
    if (aim.interact)
      el.querySelector<HTMLButtonElement>(".chart-title")?.focus({
        preventScroll: true,
      });
  }, [aim, all]);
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
      plural(ids.length, {
        one: "Duplicated {n} line",
        other: "Duplicated {n} lines",
      }),
    );
  }
  function finish(source: Link, target: string) {
    if (readOnly) return;
    edit((game) => {
      if (!connectTo(game, source, target, quests))
        notify(t("Cannot connect those cards."), { tone: "error" });
    });
    connect(undefined);
    focus(target || source.from);
  }
  function wirePoint(e: { clientX: number; clientY: number }) {
    const el = viewport.current!;
    const rect = el.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left + el.scrollLeft) / zoom,
      y: (e.clientY - rect.top + el.scrollTop) / zoom,
    };
  }
  function wireTarget(e: ReactPointerEvent) {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!viewport.current?.contains(el)) return;
    return (
      el?.closest<HTMLElement>("[data-card-id]")?.dataset.cardId ??
      cardAt(boxes, wirePoint(e))?.id
    );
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
  const numbers = useMemo(
    () => new Map(items.map((n, i) => [n.id, i + 1])),
    [items],
  );
  const cardName = (n: Item) =>
    [numbers.get(n.id), n.label, n.sub.slice(0, 40)].join(" · ");
  const peers = cursor
    ? new Set([
        ...(parents.get(cursor.id) ?? []),
        ...(children.get(cursor.id) ?? []),
      ])
    : new Set<string>();
  const markers = (b: Box) => {
    const l = lines.get(b.id);
    return [
      b.id === first && t("Start"),
      b.id === path.at(-1) ? t("Playing") : played.has(b.id) ? t("Played") : "",
      showBroken(b) && t("Broken link"),
      !quests && !depth.has(b.id) && t("Unreachable"),
      (parents.get(b.id)?.size ?? 0) > 1 && t("Join"),
      l?.requirements?.length ||
      l?.choices.some((c) => c.conditions.length || c.effects.length || c.quest)
        ? t("Rules")
        : "",
      l?.sequence?.length || l?.trigger ? t("Event") : "",
      l && l.choices.length > 1 && t("Choice"),
      l && !l.choices.length && t("End"),
      b.id !== cursor?.id && before.has(b.id) && t("Incoming"),
      b.id !== cursor?.id && after.has(b.id) && t("Outgoing"),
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
              <button onClick={() => connect(undefined)}>
                {t("Cancel link")}
              </button>
              <Picker
                label={t("Connect to")}
                value=""
                prompt={t("Select a destination…")}
                items={written.filter((n) => !quests || n.id !== link.from)}
                itemKey={(n) => n.id}
                text={cardName}
                words={(n) => n.sub}
                onChange={(id) => finish(link, id)}
              />
              {!quests && (
                <button onClick={() => finish(link, "")}>
                  {t("End here")}
                </button>
              )}
            </>
          ) : (
            <>
              {selected.length > 0 && (
                <button onClick={() => pick([])}>
                  {t("Clear selection ({n})", { n: selected.length })}
                </button>
              )}
              {!quests && !readOnly && (
                <button disabled={!cursor} onClick={duplicate}>
                  <Copy />
                  {t("Duplicate")}
                  {selected.length > 1 && " " + selected.length}
                </button>
              )}
              {folds.size > 0 && (
                <button onClick={() => fold(new Set())}>
                  {t("Expand all ({n} hidden)", { n: hidden.size })}
                </button>
              )}
              {!readOnly && (
                <button
                  title={t("Remove all pinned positions")}
                  onClick={() =>
                    edit(
                      (game) =>
                        (quests ? game.quests : game.lines).forEach(
                          (n) => delete n.position,
                        ),
                      t("Layout reset"),
                    )
                  }
                >
                  {t("Reset layout")}
                </button>
              )}
              {cursor?.position && !readOnly && (
                <button
                  title={t(
                    "Auto arrange the selected cards and keep all other pins",
                  )}
                  onClick={() =>
                    edit((game) => {
                      const ids = new Set(
                        (selected.length ? selected : [cursor]).map(
                          (b) => b.id,
                        ),
                      );
                      for (const n of quests ? game.quests : game.lines)
                        if (ids.has(n.id)) delete n.position;
                    }, t("Position unpinned"))
                  }
                >
                  {t("Unpin")}
                </button>
              )}
            </>
          )}
          <div className="grow" />
          <div
            className="flow zoom-controls"
            role="group"
            aria-label={t("Zoom")}
          >
            <button
              className="icon"
              aria-label={t("Zoom out")}
              title={t("Zoom out (Ctrl + wheel)")}
              disabled={zoom <= ZOOM_MIN}
              onClick={() => zoomTo(zoom / 1.25)}
            >
              −
            </button>
            <output aria-label={t("Zoom level")}>
              {Math.round(zoom * 100)}%
            </output>
            <button
              className="icon"
              aria-label={t("Zoom in")}
              title={t("Zoom in (Ctrl + wheel)")}
              disabled={zoom >= ZOOM_MAX}
              onClick={() => zoomTo(zoom * 1.25)}
            >
              +
            </button>
            <button title={t("Fit the whole chart in view")} onClick={fit}>
              {t("Fit")}
            </button>
          </div>

          {overflow && (
            <button aria-pressed={showMap} onClick={() => toggleMap(!showMap)}>
              {t("Minimap")}
            </button>
          )}
          <button
            title={full ? t("Exit fullscreen") : t("Fullscreen")}
            aria-label={full ? t("Exit fullscreen") : t("Fullscreen")}
            onClick={() => expand(!full)}
          >
            {full ? <Minimize /> : <Maximize />}
          </button>
        </div>
        <div className="flow chart-context">
          {cursor && (
            <strong title={markers(cursor)}>
              {cursor.label} · {markers(cursor) || t("Dialogue")}
            </strong>
          )}
          {cursor && !quests && (
            <button onClick={() => inspect(cursor.id)}>
              {t("Inspect line")}
            </button>
          )}
          {!!peers.size && cursor && (
            <select
              value=""
              aria-label={t("Follow connection")}
              onChange={(e) => {
                if (e.target.value) reveal(e.target.value);
              }}
            >
              <option value="">{t("Follow connection…")}</option>
              {[...peers].map((id) => (
                <option key={id} value={id}>
                  {parents.get(cursor.id)?.has(id) ? t("From") : t("To")} ·{" "}
                  {all.get(id)?.label} · {all.get(id)?.sub.slice(0, 52)}
                </option>
              ))}
            </select>
          )}
          {items.length > WHOLE && (
            <Picker
              label={t("Find a card")}
              value=""
              prompt={t("Find a card…")}
              items={written}
              itemKey={(n) => n.id}
              text={cardName}
              words={(n) => n.sub}
              onChange={(id) => reveal(id)}
            />
          )}
          {!!path.length && !quests && (
            <button onClick={() => reveal(path.at(-1)!)}>
              {t("Find playhead")}
            </button>
          )}
          <small className="grow" role="status">
            {link
              ? t("Choose a card or a destination.")
              : quests
                ? t("Arrows point to prerequisites.")
                : readOnly
                  ? t("Read-only view.")
                  : t("Drag a grip to move. Select or drag a reply to link.")}
          </small>
        </div>
      </div>
      <div className="chart-frame">
        <div
          className="scroll flow-viewport"
          role="region"
          aria-label={quests ? t("Quest graph") : t("Conversation graph")}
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
            panned.current = false;
            pan.current = {
              x: e.clientX + e.currentTarget.scrollLeft,
              y: e.clientY + e.currentTarget.scrollTop,
            };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!pan.current || !e.currentTarget.hasPointerCapture(e.pointerId))
              return;
            const x = pan.current.x - e.clientX,
              y = pan.current.y - e.clientY;
            if (
              Math.hypot(
                x - e.currentTarget.scrollLeft,
                y - e.currentTarget.scrollTop,
              ) > 3
            )
              panned.current = true;
            e.currentTarget.scrollTo(x, y);
          }}
          onPointerUp={(e) => {
            if (!far || e.button !== 0 || (pan.current && panned.current))
              return;
            if ((e.target as Element).closest(".node")) return;
            const card = cardAt(boxes, wirePoint(e));
            if (!card) return;
            if (link) finish(link, card.id);
            else if (e.ctrlKey || e.metaKey || e.shiftKey) toggle(card.id);
            else focus(card.id);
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
              role="list"
              style={{
                width: Math.max(room.w / zoom, width),
                height: Math.max(room.h / zoom, height),
                transform: `scale(${zoom})`,
                // The dots run together from far away.
                background: far ? "none" : undefined,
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
                {outlines ? (
                  <>
                    <path
                      fill="var(--card)"
                      stroke="var(--dim)"
                      d={outlines.cards}
                      strokeWidth={1 / zoom}
                    />
                    {(["plain", "traced", "played"] as const).map((look) => (
                      <path
                        key={look}
                        d={outlines.lines[look]}
                        stroke={ink[look]}
                        fill="none"
                        strokeWidth={Math.max(wide[look], 0.8 / zoom)}
                      />
                    ))}
                  </>
                ) : (
                  arrows
                    .filter((a) => boxes.length <= WHOLE || a.crosses(part))
                    .map((a) => (
                      <path
                        key={a.key}
                        d={a.path()}
                        stroke={ink[a.look]}
                        fill="none"
                        strokeWidth={wide[a.look]}
                        markerEnd="url(#tip)"
                      />
                    ))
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
              {cards.map(now).map((b) => {
                const muted = !before.has(b.id) && !after.has(b.id);
                const heading = markers(b);
                const item = lines.get(b.id);
                const label = b.label + " · " + (b.sub || t("Untitled"));
                return (
                  <div
                    key={b.id}
                    className="node"
                    role="listitem"
                    aria-posinset={places.get(b.id)}
                    aria-setsize={places.size || undefined}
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
                    onFocusCapture={() => focus(b.id)}
                  >
                    <button
                      className="chart-grip"
                      title={heading || t("Move with arrow keys")}
                      aria-label={t("Move {name}", {
                        name:
                          b.label +
                          " · " +
                          (heading || (quests ? t("Quest") : t("Dialogue"))),
                      })}
                      disabled={readOnly}
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        drag.current = {
                          x: e.clientX,
                          y: e.clientY,
                          id: b.id,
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
                      <span>
                        {heading || (quests ? t("Quest") : t("Dialogue"))}
                      </span>
                    </button>
                    {editing === b.id && !readOnly ? (
                      <textarea
                        autoFocus
                        aria-label={t("Edit text for {name}", {
                          name: b.label,
                        })}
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
                          link ? t("Connect to this destination") : undefined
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
                          <small>{b.sub || t("Empty line")}</small>
                        </span>
                        {link && <Link2 />}
                      </button>
                    )}
                    <div className="chart-controls">
                      {!readOnly && (
                        <input
                          type="checkbox"
                          checked={picked.includes(b.id)}
                          aria-label={t("Select {name}", { name: label })}
                          onChange={() => toggle(b.id)}
                        />
                      )}
                      {!quests && !readOnly && (
                        <button
                          title={t("Edit text")}
                          aria-label={t("Edit text for {name}", {
                            name: label,
                          })}
                          onClick={() => beginEdit(b.id)}
                        >
                          <Pencil />
                        </button>
                      )}
                      {!!children.get(b.id)?.size && (
                        <button
                          title={
                            folds.has(b.id)
                              ? t("Expand branch")
                              : t("Fold branch")
                          }
                          aria-expanded={!folds.has(b.id)}
                          aria-label={
                            folds.has(b.id)
                              ? t("Expand {name}", { name: label })
                              : t("Fold {name}", { name: label })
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
                        ? t("End")
                        : !target
                          ? t("Missing destination")
                          : (rules?.conditions.length
                              ? t("Rule") + " · "
                              : "") +
                            (folds.has(b.id)
                              ? t("Folded") + " · "
                              : isJump
                                ? t("Jump") + " · "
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
                              }, t("Quest dependency removed"));
                            else if (
                              link?.choice === c.id &&
                              link.from === b.id
                            )
                              connect(undefined);
                            else connect(source);
                          }}
                        >
                          <span>
                            {c.text || t("Continue")}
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
            aria-label={t(
              "Minimap, arrow keys to pan or Enter to centre selection",
            )}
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
              <path d={miniature.all} fill="var(--edge)" />
              <path d={miniature.played} fill="var(--series-2)" />
              {cursor && <path d={outline([cursor])} fill="var(--accent)" />}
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
          <summary>
            {t("Branch checks")} · {issues.length + broken.length}
          </summary>
          <small>
            {t(
              "Reachability starts at the selected opening. A loop can be intentional.",
            )}
          </small>
          <Virtual
            items={broken}
            itemKey={(n) => n.id}
            label={t("Broken links")}
            estimate={40}
          >
            {(n) => (
              <button onClick={() => reveal(n.id)}>
                {t("Broken link")} · {n.label} · {n.sub}
              </button>
            )}
          </Virtual>
          <Virtual
            items={issues.map((text, i) => ({ id: String(i), text }))}
            itemKey={(x) => x.id}
            label={t("Issues")}
            estimate={40}
          >
            {(x) => <p>{x.text}</p>}
          </Virtual>
        </details>
      )}
    </div>
  );
}

import {
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { flushSync } from "react-dom";

export type VirtualList = {
  /**
   * Draws a row, scrolls to it and hands over its element, for example to
   * focus a field in it. The row may also arrive with the next change.
   */
  reveal: (
    key: string,
    options?: {
      block?: ScrollLogicalPosition;
      found?: (row: HTMLElement) => void;
    },
  ) => void;
};

/** Pixels drawn above and below the visible part. */
const margin = 700;
/**
 * True when the browser holds the page still while something above changes
 * height. Safari 27 says that it does, but the page still jumps when rows are
 * drawn while scrolling up, so the list does it there.
 */
const anchors = () =>
  CSS.supports("overflow-anchor", "auto") &&
  !navigator.vendor.startsWith("Apple");
/** The boxes that can hide part of an element, from the inside out. */
function clippers(el: Element) {
  const list: Element[] = [];
  for (let up = el.parentElement; up; up = up.parentElement)
    if (
      up !== document.body &&
      up !== document.documentElement &&
      getComputedStyle(up).overflowY !== "visible"
    )
      list.push(up);
  return list;
}

// One listener serves every list on the page. All of them read the layout
// first and draw together, before the scrolled page is painted.
const watching = new Set<(at: Node) => void>();
const scrolled = (e: Event) =>
  flushSync(() => watching.forEach((look) => look(e.target as Node)));
function watchScroll(look: (at: Node) => void) {
  if (!watching.size)
    document.addEventListener("scroll", scrolled, {
      capture: true,
      passive: true,
    });
  watching.add(look);
  return () => {
    watching.delete(look);
    if (!watching.size)
      document.removeEventListener("scroll", scrolled, { capture: true });
  };
}

function Row({
  name,
  position,
  size,
  gap,
  held,
  mount,
  children,
}: {
  name: string;
  position?: number;
  size?: number;
  gap?: number | string;
  held: (name: string) => void;
  mount: (name: string, el: HTMLElement) => () => void;
  children: ReactNode;
}) {
  const el = useRef<HTMLDivElement>(null);
  const added = useEffectEvent(() => mount(name, el.current!));
  useLayoutEffect(() => added(), []);
  return (
    <div
      ref={el}
      role="listitem"
      aria-posinset={position}
      aria-setsize={size}
      // Keeps the margins of its content inside, so the height is complete.
      style={{ display: "flow-root", paddingBlockEnd: gap }}
      onFocusCapture={() => held(name)}
    >
      {children}
    </div>
  );
}

/**
 * A long list that draws only the rows near the visible part. Rows stay in
 * the normal flow, with empty space standing in for the others, so they can
 * have any height and change it. Short lists are drawn whole.
 *
 * The first and last row, and the focused row with its neighbours, are always
 * drawn: Tab goes through the rows in order and typing never loses its field.
 * The browser's own search only finds drawn rows, so give a long list a
 * search field that filters `items`.
 */
export function Virtual<T>({
  items,
  itemKey,
  children,
  estimate = 80,
  gap,
  whole = 60,
  label,
  className,
  ref,
}: {
  items: T[];
  /** A unique, stable name for the row. Its height is remembered under it. */
  itemKey: (item: T) => string;
  children: (item: T, index: number) => ReactNode;
  /** The likely height of a row in pixels, until some have been measured. */
  estimate?: number;
  /** Space between rows. A CSS gap on the list would also apply to spaces. */
  gap?: number | string;
  /** Lists up to this length are drawn whole. */
  whole?: number;
  /** The accessible name of the list. */
  label?: string;
  className?: string;
  ref?: Ref<VirtualList>;
}) {
  const root = useRef<HTMLDivElement>(null);
  const rows = useRef(new Map<string, HTMLElement>());
  const names = useRef(new WeakMap<Element, string>());
  const heights = useRef(new Map<string, number>());
  const typical = useRef(0);
  const clips = useRef<Element[]>([]);
  const sizes = useRef<ResizeObserver>(undefined);
  // The first visible row and its place in the scrolled content.
  const steady = useRef<{ key: string; at: number }>(undefined);
  // Where the page was, and when it last moved down.
  const travel = useRef({ top: 0, down: -Infinity });
  const passes = useRef(0);
  const [span, setSpan] = useState({ from: 0, to: 12 });
  const [held, hold] = useState("");
  const [, redraw] = useState(0);
  const [aim, setAim] = useState<{
    key: string;
    block: ScrollLogicalPosition;
    found?: (row: HTMLElement) => void;
  }>();

  const count = items.length;
  const all = count <= whole;
  const keys = items.map(itemKey);
  // Where each row starts, from measured heights where there are any.
  const tops = [0];
  if (!all)
    for (let i = 0; i < count; i++)
      tops.push(
        tops[i] +
          (heights.current.get(keys[i]) ?? (typical.current || estimate)),
      );
  let drawn: number[];
  if (all) drawn = keys.map((_, i) => i);
  else {
    const wanted = new Set([0, count - 1]);
    for (let i = span.from; i < Math.min(span.to, count); i++) wanted.add(i);
    for (const key of [held, aim?.key]) {
      const at = key ? keys.indexOf(key) : -1;
      if (at >= 0)
        for (let i = Math.max(0, at - 2); i <= at + 2 && i < count; i++)
          wanted.add(i);
    }
    drawn = [...wanted].sort((a, b) => a - b);
  }

  const scroller = () =>
    clips.current.find((el) => el.scrollHeight > el.clientHeight) ??
    document.scrollingElement!;
  const placeOf = (row: HTMLElement) =>
    row.getBoundingClientRect().top + scroller().scrollTop;

  /** Finds the rows near the visible part. True when others must be drawn. */
  const look = useEffectEvent(() => {
    const el = root.current;
    if (all || !el) return false;
    const box = el.getBoundingClientRect();
    // Inside a closed section. Opening it changes the size and looks again.
    if (!box.width) return false;
    let top = 0,
      bottom = innerHeight;
    for (const clip of clips.current) {
      const edge = clip.getBoundingClientRect();
      top = Math.max(top, edge.top);
      bottom = Math.min(bottom, edge.bottom);
    }
    if (!anchors()) {
      const now = scroller().scrollTop;
      if (now > travel.current.top + 1) travel.current.down = performance.now();
      if (now < travel.current.top - 1) travel.current.down = -Infinity;
      travel.current.top = now;
      steady.current = undefined;
      for (const i of drawn) {
        const row = rows.current.get(keys[i]);
        if (!row || row.getBoundingClientRect().bottom <= top) continue;
        steady.current = { key: keys[i], at: placeOf(row) };
        break;
      }
    }
    /** The row at a distance from the top of the list. */
    const rowAt = (y: number) => {
      let low = 0,
        high = count;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (tops[middle + 1] <= y) low = middle + 1;
        else high = middle;
      }
      return low;
    };
    const from = rowAt(top - margin - box.top),
      to = Math.min(count, rowAt(bottom + margin - box.top) + 1);
    if (from === span.from && to === span.to) return false;
    setSpan({ from, to });
    return true;
  });
  const scroll = useEffectEvent((at: Node) => {
    if (at.contains(root.current)) look();
  });
  function mount(name: string, el: HTMLElement) {
    rows.current.set(name, el);
    names.current.set(el, name);
    sizes.current?.observe(el);
    return () => {
      if (rows.current.get(name) === el) rows.current.delete(name);
      sizes.current?.unobserve(el);
    };
  }

  useImperativeHandle(
    ref,
    () => ({
      reveal(key, { block = "center", found } = {}) {
        setAim({ key, block, found });
      },
    }),
    [],
  );

  useLayoutEffect(() => {
    if (all) return;
    const el = root.current!;
    let frame = 0;
    // Rows are measured again when they change, for example while typing.
    const observer = new ResizeObserver((entries) => {
      let changed = false;
      for (const { target } of entries) {
        const key = names.current.get(target);
        const height = target.getBoundingClientRect().height;
        // A hidden list has no heights worth keeping.
        if (key === undefined || !height) continue;
        if (Math.abs((heights.current.get(key) ?? 0) - height) < 0.5) continue;
        heights.current.set(key, height);
        changed = true;
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (changed) redraw((n) => n + 1);
        look();
      });
    });
    const find = () => {
      clips.current = clippers(el);
      for (const box of [el, ...clips.current]) observer.observe(box);
    };
    sizes.current = observer;
    find();
    for (const row of rows.current.values()) observer.observe(row);
    const stop = watchScroll((at) => scroll(at));
    window.addEventListener("resize", find);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      sizes.current = undefined;
      stop();
      window.removeEventListener("resize", find);
    };
  }, [all]);

  // Runs after every change, before it is painted: measures new rows, keeps
  // the visible ones in place and draws what is missing.
  const settle = useEffectEvent(() => {
    let settled = true;
    if (!all) {
      let fresh = false;
      for (const [key, row] of rows.current) {
        if (heights.current.has(key)) continue;
        const height = row.getBoundingClientRect().height;
        if (!height) continue;
        heights.current.set(key, height);
        fresh = true;
      }
      if (fresh && !typical.current) {
        const known = [...heights.current.values()];
        typical.current = known.reduce((a, b) => a + b) / known.length;
      }
      const old = steady.current,
        row = old && rows.current.get(old.key);
      if (row && !aim && !anchors()) {
        const moved = placeOf(row) - old.at;
        // Setting the place ends a swipe. On the way down nobody sees a row
        // land a little off, so leave the swipe alone.
        const swiping = performance.now() - travel.current.down < 200;
        if (scroller().scrollTop && Math.abs(moved) >= 1 && !swiping) {
          scroller().scrollTop += moved;
          travel.current.top = scroller().scrollTop;
          old.at += moved;
        }
      }
      // The limit is a safeguard. Two or three passes are normal.
      if (passes.current < 12) {
        if (fresh) redraw((n) => n + 1);
        settled = !fresh && !look();
      }
      passes.current = settled ? 0 : passes.current + 1;
    }
    if (!aim) return;
    const row = rows.current.get(aim.key);
    if (row) {
      row.scrollIntoView({ block: aim.block, behavior: "instant" });
      // Rows around it can differ from their estimates, so go there again.
      if (!settled) return;
      aim.found?.(row);
      setAim(undefined);
    } else {
      // Don't jump to a row that only turns up much later.
      setTimeout(() => setAim((now) => (now === aim ? undefined : now)), 1000);
    }
  });
  useLayoutEffect(() => settle());

  if (!count) return null;
  let next = 0;
  return (
    <div
      ref={root}
      role="list"
      aria-label={label}
      className={className}
      style={all || anchors() ? undefined : { overflowAnchor: "none" }}
    >
      {drawn.flatMap((i) => {
        const space = tops[i] - tops[next];
        const from = next;
        next = i + 1;
        return [
          !all && i > from && (
            <div
              key={"space:" + keys[from]}
              aria-hidden="true"
              style={{ height: space, overflowAnchor: "none" }}
            />
          ),
          <Row
            key={"row:" + keys[i]}
            name={keys[i]}
            position={all ? undefined : i + 1}
            size={all ? undefined : count}
            gap={i < count - 1 ? gap : undefined}
            held={hold}
            mount={mount}
          >
            {children(items[i], i)}
          </Row>,
        ];
      })}
    </div>
  );
}

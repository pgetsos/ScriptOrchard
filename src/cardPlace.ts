import { useEffectEvent, useLayoutEffect, type RefObject } from "react";
import { composing } from "./keys";

type Line = { top: number; bottom: number; left: number };
/** A lower card is of no use, so it covers the line instead. */
const least = 180;
/**
 * Keeps a card next to a line of text, below it where there is room, and
 * within the part of the screen that a phone's keyboard leaves. Escape closes.
 */
export function useCardPlace(
  card: RefObject<HTMLElement | null>,
  line: () => Line | undefined,
  leave: () => void,
) {
  const place = useEffectEvent(() => {
    const el = card.current,
      at = el && line();
    if (!at) return;
    const screen = window.visualViewport;
    const top = screen?.offsetTop ?? 0,
      left = screen?.offsetLeft ?? 0,
      width = screen?.width ?? innerWidth,
      height = screen?.height ?? innerHeight;
    // Between the line and an edge of the screen there may be less room than
    // the card would like. It scrolls then, and leaves the line in view.
    const most = Math.max(top + height - at.bottom, at.top - top) - 16;
    if (most < least) el.style.removeProperty("--room");
    else el.style.setProperty("--room", most + "px");
    const size = el.getBoundingClientRect();
    const below = at.bottom + 8,
      above = at.top - size.height - 8;
    const y = below + size.height <= top + height - 8 ? below : above;
    const within = (v: number, from: number, room: number) =>
      Math.max(from + 8, Math.min(v, from + room - 8)) + "px";
    el.style.top = within(y, top, height - size.height);
    el.style.left = within(at.left - 24, left, width - size.width);
  });
  const done = useEffectEvent(leave);
  useLayoutEffect(() => {
    const el = card.current!;
    const move = () => place();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || composing(e)) return;
      e.preventDefault();
      e.stopPropagation();
      done();
    };
    el.addEventListener("keydown", key);
    const screen = window.visualViewport;
    window.addEventListener("scroll", move, true);
    window.addEventListener("resize", move);
    screen?.addEventListener("resize", move);
    screen?.addEventListener("scroll", move);
    return () => {
      el.removeEventListener("keydown", key);
      window.removeEventListener("scroll", move, true);
      window.removeEventListener("resize", move);
      screen?.removeEventListener("resize", move);
      screen?.removeEventListener("scroll", move);
    };
  }, [card]);
  useLayoutEffect(() => place());
}

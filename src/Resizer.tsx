import "./desk.css";
import { t } from "./i18n";
import { useEffect, useRef, useState } from "react";

const clamp = (n: number, min: number, max: number) =>
  Math.round(Math.max(min, Math.min(max, n)));

/** The space a panel may take changes with the window. */
export function useWindowWidth() {
  const [width, measure] = useState(innerWidth);
  useEffect(() => {
    const resize = () => measure(innerWidth);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  return width;
}

/**
 * The bar between two panels. Drag it, or focus it and use the arrow keys,
 * Home and End. A double click or Enter goes back to the usual size.
 *
 * `box` measures the panel that grows, so dragging works the same on either
 * side of the bar and in right-to-left layouts. `total` turns pixels into a
 * share when the size is a percentage.
 */
export function Resizer({
  label,
  className,
  controls,
  horizontal = false,
  value,
  min,
  max,
  usual,
  step = 16,
  unit = "px",
  box,
  total,
  resize,
}: {
  label: string;
  className?: string;
  controls?: string;
  /** The panels are stacked, so the bar moves up and down. */
  horizontal?: boolean;
  value: number;
  min: number;
  max: number;
  usual: number;
  step?: number;
  unit?: "px" | "%";
  box: () => Element | null | undefined;
  total?: () => Element | null | undefined;
  resize: (size: number) => void;
}) {
  const grip = useRef<HTMLDivElement>(null);
  const drag = useRef<{ at: number; size: number; sign: number } | null>(null);
  const now = clamp(value, min, max);
  const length = (rect: DOMRect) => (horizontal ? rect.height : rect.width);
  /** 1 when moving right or down makes the panel larger. */
  function sign() {
    const panel = box()?.getBoundingClientRect(),
      own = grip.current?.getBoundingClientRect();
    if (!panel || !own) return 1;
    return horizontal
      ? own.top + own.height / 2 >= panel.top + panel.height / 2
        ? 1
        : -1
      : own.left + own.width / 2 >= panel.left + panel.width / 2
        ? 1
        : -1;
  }
  const set = (size: number) => resize(clamp(size, min, max));
  return (
    <div
      ref={grip}
      role="separator"
      tabIndex={0}
      className={"resizer " + (className ?? "")}
      aria-label={label}
      aria-controls={controls}
      aria-orientation={horizontal ? "horizontal" : "vertical"}
      aria-valuenow={now}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuetext={
        unit === "%" ? now + "%" : t("{n} pixels", { n: String(now) })
      }
      title={t("Drag to resize, or use the arrow keys. Double-click to reset.")}
      onDoubleClick={() => set(usual)}
      onPointerDown={(e) => {
        if (e.button) return;
        const panel = box()?.getBoundingClientRect();
        if (!panel) return;
        const whole = total?.()?.getBoundingClientRect();
        drag.current = {
          at: horizontal ? e.clientY : e.clientX,
          size: length(panel),
          // One pixel in the unit of the size.
          sign: sign() * (whole ? 100 / Math.max(1, length(whole)) : 1),
        };
        if (whole) drag.current.size *= 100 / Math.max(1, length(whole));
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const from = drag.current;
        if (from && e.currentTarget.hasPointerCapture(e.pointerId))
          set(
            from.size +
              ((horizontal ? e.clientY : e.clientX) - from.at) * from.sign,
          );
      }}
      onLostPointerCapture={() => (drag.current = null)}
      onKeyDown={(e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const [back, on] = horizontal
          ? ["ArrowUp", "ArrowDown"]
          : ["ArrowLeft", "ArrowRight"];
        if (e.key === back) set(now - step * sign());
        else if (e.key === on) set(now + step * sign());
        else if (e.key === "Home") set(min);
        else if (e.key === "End") set(max);
        else if (e.key === "Enter") set(usual);
        else return;
        e.preventDefault();
      }}
    />
  );
}

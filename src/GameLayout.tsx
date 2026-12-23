import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  PanelLeft,
  PanelRight,
  Maximize2,
  Minimize2,
  RotateCcw,
  Rows3,
} from "lucide-react";
import type { Studio } from "./store";
import { t } from "./i18n";

const defaults = {
  left: 268,
  right: 364,
  collapsed: false,
  inspect: false,
  compact: false,
};
type Layout = typeof defaults;
function initial(): Layout {
  try {
    const saved = JSON.parse(localStorage.getItem("game.layout.1") || "{}");
    const result = { ...defaults };
    for (const k of ["left", "right"] as const)
      if (Number.isFinite(saved[k]))
        result[k] = Math.max(
          k === "left" ? 210 : 310,
          Math.min(k === "left" ? 420 : 540, saved[k]),
        );
    for (const k of ["collapsed", "inspect", "compact"] as const)
      result[k] = saved[k] === true;
    return result;
  } catch {
    return defaults;
  }
}

export function useLayout() {
  const [layout, set] = useState(initial);
  useEffect(() => {
    try {
      localStorage.setItem("game.layout.1", JSON.stringify(layout));
    } catch {}
  }, [layout]);
  const change = (patch: Partial<Layout>) =>
    set((prev) => ({ ...prev, ...patch }));
  const style = {
    "--nav-width": layout.left + "px",
    "--detail-width": layout.right + "px",
  } as CSSProperties;
  return { layout, change, style };
}
type LayoutProps = ReturnType<typeof useLayout>;

export function LayoutControls({
  s,
  panels,
  close,
  inspect,
}: {
  s: Studio;
  panels: LayoutProps;
  close: () => void;
  inspect: () => void;
}) {
  const { layout, change } = panels;
  return (
    <div
      className="game-layout-tools"
      role="group"
      aria-label={t("Workspace layout")}
    >
      <button
        className="nav-toggle"
        aria-label={t("Line navigator")}
        title={t("Line navigator")}
        aria-pressed={!layout.collapsed}
        onClick={() => change({ collapsed: !layout.collapsed })}
      >
        <PanelLeft />
      </button>
      <button
        title={t("Compact spacing")}
        aria-label={t("Compact spacing")}
        aria-pressed={layout.compact}
        onClick={() => change({ compact: !layout.compact })}
      >
        <Rows3 />
      </button>
      <button
        aria-label={t("Line details")}
        title={t("Line details")}
        aria-pressed={layout.inspect}
        onClick={layout.inspect ? close : inspect}
      >
        <PanelRight />
        <span>{t("Details")}</span>
      </button>
      <button
        title={t("Reset layout")}
        aria-label={t("Reset workspace layout")}
        onClick={() => {
          change(defaults);
          s.setFocus(false);
        }}
      >
        <RotateCcw />
      </button>
      <button
        title={s.focus ? t("Exit focus") : t("Focus on writing")}
        aria-label={s.focus ? t("Exit focus") : t("Focus on writing")}
        aria-pressed={s.focus}
        onClick={() => s.setFocus(!s.focus)}
      >
        {s.focus ? <Minimize2 /> : <Maximize2 />}
      </button>
    </div>
  );
}

export function PanelGrip({
  panels,
  side,
}: {
  panels: LayoutProps;
  side: "left" | "right";
}) {
  const drag = useRef<{ x: number; width: number } | null>(null);
  const left = side === "left",
    min = left ? 210 : 310,
    max = left ? 420 : 540;
  const value = panels.layout[side];
  const resize = (n: number) =>
    panels.change({ [side]: Math.round(Math.max(min, Math.min(max, n))) });
  return (
    <div
      role="separator"
      aria-label={left ? t("Resize navigator") : t("Resize line details")}
      aria-orientation="vertical"
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      className={"panel-grip grip-" + side}
      onDoubleClick={() => resize(defaults[side])}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        drag.current = { x: e.clientX, width: value };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (drag.current && e.currentTarget.hasPointerCapture(e.pointerId))
          resize(
            drag.current.width + (e.clientX - drag.current.x) * (left ? 1 : -1),
          );
      }}
      onLostPointerCapture={() => (drag.current = null)}
      onKeyDown={(e) => {
        if (e.key === "Home") resize(min);
        else if (e.key === "End") resize(max);
        else if (e.key === "ArrowLeft" || e.key === "ArrowRight")
          resize(value + ((e.key === "ArrowRight") === left ? 16 : -16));
        else return;
        e.preventDefault();
      }}
    />
  );
}

// Mobile browsers move the visual viewport while the software keyboard opens.
export function useGameViewport() {
  useEffect(() => {
    const vv = window.visualViewport;
    const shell = document.querySelector<HTMLElement>(".game-workspace");
    if (!shell) return;
    let timer = 0;
    function fit() {
      const el = document.activeElement;
      const editing =
        el instanceof HTMLElement &&
        el.matches("input,textarea,[contenteditable=true]") &&
        shell!.contains(el);
      const inset =
        editing && vv && vv.scale === 1
          ? Math.max(0, innerHeight - vv.height - vv.offsetTop)
          : 0;
      shell!.style.setProperty("--keyboard-inset", inset + "px");
      // Avoid moving a button out from under the pointer on field blur.
      shell!.toggleAttribute("data-typing", inset > 80 && innerWidth <= 700);
      window.clearTimeout(timer);
      if (editing && innerWidth <= 700)
        timer = window.setTimeout(() => {
          if (document.activeElement !== el) return;
          const rect = el.getBoundingClientRect();
          if (rect.bottom > (vv?.height ?? innerHeight) - 72 || rect.top < 60)
            el.scrollIntoView({ block: "center", inline: "nearest" });
        }, 120);
    }
    const onBlur = () => requestAnimationFrame(fit);
    vv?.addEventListener("resize", fit);
    window.addEventListener("resize", fit);
    document.addEventListener("focusin", fit);
    document.addEventListener("focusout", onBlur);
    return () => {
      clearTimeout(timer);
      vv?.removeEventListener("resize", fit);
      window.removeEventListener("resize", fit);
      document.removeEventListener("focusin", fit);
      document.removeEventListener("focusout", onBlur);
    };
  }, []);
}

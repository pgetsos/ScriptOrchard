import { Summary } from "./Summary";
import { sceneTitle } from "./ui";
import { useEffect, useRef, useState, useEffectEvent } from "react";
import { outline } from "../shared/model";
import { excerpt } from "../shared/text";
import type { Studio } from "./store";
import { t } from "./i18n";
export function Cork({ s, visible }: { s: Studio; visible: Set<string> }) {
  const ref = useRef({ x: 0, y: 0 }),
    [moving, set] = useState<{ id: string; x: number; y: number }>();
  const cards = s.rows
    .map((r, i) => ({
      ...r,
      ...(moving?.id === r.scene.id
        ? moving
        : r.scene.pin || {
            x: 20 + (i % 3) * 284,
            y: 20 + Math.floor(i / 3) * 204,
          }),
    }))
    .filter((c) => visible.has(c.scene.id));
  const scroller = useRef<HTMLDivElement>(null);
  const first = cards[0];
  const showFirst = useEffectEvent(() => {
    const box = scroller.current;
    if (box && first && visible.size < s.rows.length) {
      box.scrollLeft = first.x - 20;
      box.scrollTop = first.y - 20;
    }
  });
  useEffect(() => showFirst(), [first?.scene.id, visible.size, s.rows.length]);
  return (
    // Cards keep their places. Only what is written on them turns around.
    <div className="scroll" ref={scroller} dir="ltr">
      <div
        className="map cork"
        style={{
          width: Math.max(900, ...cards.map((c) => c.x + 325)),
          height: Math.max(680, ...cards.map((c) => c.y + 240)),
        }}
      >
        {cards.map(({ scene, n, si, x, y }) => (
          <section
            key={scene.id}
            dir={document.documentElement.dir}
            style={{ left: x, top: y }}
          >
            <button
              className="handle"
              disabled={s.user.role === "viewer"}
              title={t(
                "Drag or press arrow keys to move. Hold Shift for larger steps.",
              )}
              onKeyDown={(e) => {
                if (
                  !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(
                    e.key,
                  )
                )
                  return;
                e.preventDefault();
                const step = e.shiftKey ? 40 : 10;
                const clamp = (n: number) => Math.min(99000, Math.max(0, n));
                s.update((p) => {
                  const target = outline(p).find(
                    (r) => r.scene.id === scene.id,
                  );
                  if (target)
                    target.scene.pin = {
                      x: clamp(
                        x +
                          (e.key === "ArrowLeft"
                            ? -step
                            : e.key === "ArrowRight"
                              ? step
                              : 0),
                      ),
                      y: clamp(
                        y +
                          (e.key === "ArrowUp"
                            ? -step
                            : e.key === "ArrowDown"
                              ? step
                              : 0),
                      ),
                    };
                });
              }}
              onPointerDown={(e) => {
                ref.current = { x: e.clientX - x, y: e.clientY - y };
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId))
                  set({
                    id: scene.id,
                    x: Math.min(99000, Math.max(0, e.clientX - ref.current.x)),
                    y: Math.min(99000, Math.max(0, e.clientY - ref.current.y)),
                  });
              }}
              onPointerCancel={() => set(undefined)}
              onPointerUp={() => {
                if (moving)
                  s.undoable(
                    t("Moved card {number}", { number: n + "." + (si + 1) }),
                    (p) => {
                      const r = outline(p).find(
                        (r) => r.scene.id === moving.id,
                      );
                      if (r) r.scene.pin = { x: moving.x, y: moving.y };
                    },
                  );
                set(undefined);
              }}
            >
              <span aria-hidden="true">⠿</span>
              <span>
                <span className="sr-only">{t("Move card")} </span>
                {n}.{si + 1} · {t(scene.status || "Planned")}
              </span>
            </button>
            <button onClick={() => s.go(scene.id)}>{sceneTitle(scene)}</button>
            <Summary
              sceneId={scene.id}
              text={scene.summary || scene.beats || excerpt(scene)}
            />
          </section>
        ))}
      </div>
    </div>
  );
}

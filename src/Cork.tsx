import { Summary } from "./Summary";
import { sceneTitle } from "./ui";
import { useEffect, useRef, useState } from "react";
import { outline } from "../server/model";
import type { Studio } from "./store";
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
  useEffect(() => {
    const box = scroller.current;
    if (box && first && visible.size < s.rows.length) {
      box.scrollLeft = first.x - 20;
      box.scrollTop = first.y - 20;
    }
  }, [first?.scene.id, visible.size, s.rows.length]);
  return (
    <div className="scroll" ref={scroller}>
      <div
        className="map cork"
        style={{
          width: Math.max(900, ...cards.map((c) => c.x + 325)),
          height: Math.max(680, ...cards.map((c) => c.y + 240)),
        }}
      >
        {cards.map(({ scene, n, si, x, y }) => (
          <section key={scene.id} style={{ left: x, top: y }}>
            <button
              className="handle"
              aria-label={"Move card " + n + "." + (si + 1)}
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
                  s.update((p) => {
                    const r = outline(p).find((r) => r.scene.id === moving.id);
                    if (r) r.scene.pin = { x: moving.x, y: moving.y };
                  });
                set(undefined);
              }}
            >
              ⠿ {n}.{si + 1} · {scene.status || "Planned"}
            </button>
            <button onClick={() => s.go(scene.id)}>
              {sceneTitle(scene)}
            </button>
            <Summary
              sceneId={scene.id}
              text={
                scene.summary ||
                scene.beats ||
                scene.body.replace(/<[^>]+>/g, " ").slice(0, 136)
              }
            />
          </section>
        ))}
      </div>
    </div>
  );
}

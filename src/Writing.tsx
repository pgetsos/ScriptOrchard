import "./prosemirror.css";
import "./text.css";
import { useLayoutEffect, useRef, useState } from "react";
import { keep, recallText } from "./local";
import { Resizer, useWindowWidth } from "./Resizer";
import { SceneEditor } from "./SceneEditor";
import { book, type Studio } from "./store";

export { manuscriptLinks, safeBody } from "./manuscript";

/** The manuscript page: one scene, or two of them next to each other. */
export function Writing({ s }: { s: Studio }) {
  const other = s.rows.find((r) => r.scene.id === s.split && r !== s.row);
  const split = !!other;
  const papers = useRef<HTMLDivElement>(null);
  // The style sheet decides from which width the scenes are above each other.
  const width = useWindowWidth(),
    [stacked, stack] = useState(false);
  useLayoutEffect(() => {
    if (papers.current)
      stack(getComputedStyle(papers.current).flexDirection === "column");
  }, [width, split]);
  const sizeKey = "split-size:" + book;
  const [portion, share] = useState(
    () => Number.parseFloat(recallText(sizeKey)) || 50,
  );
  return (
    <div
      ref={papers}
      className={"papers " + (other ? "split" : "")}
      style={{ "--portion": portion + "%" } as React.CSSProperties}
    >
      <SceneEditor key={s.row.scene.id} s={s} />
      {other && (
        <Resizer
          className="splitter"
          label="Resize split"
          horizontal={stacked}
          unit="%"
          step={2}
          value={portion}
          min={28}
          max={72}
          usual={50}
          box={() => papers.current?.firstElementChild}
          total={() => papers.current}
          resize={(size) => {
            share(size);
            keep(sizeKey, size + "%");
          }}
        />
      )}
      {other && <SceneEditor key={"second" + other.scene.id} s={s} second />}
    </div>
  );
}

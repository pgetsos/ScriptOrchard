import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { book } from "./store";
export function Summary({
  sceneId,
  text,
  onChange,
}: {
  sceneId: string;
  text: string;
  onChange?: (value: string) => void;
}) {
  const key = "board-summary:" + book + ":" + sceneId;
  const [expanded, setExpanded] = useState(
    () => localStorage.getItem(key) === "true",
  );
  const [editing, edit] = useState(false);
  const [over, setOver] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const p = ref.current;
    if (!p) return;
    const measure = () =>
      setOver(
        p.scrollHeight > parseFloat(getComputedStyle(p).lineHeight) * 3 + 1,
      );
    // Calls before the first paint, and for a card out of sight once it shows.
    // The answer counts at once, or the card would grow after it appeared.
    const observer = new ResizeObserver(() => flushSync(measure));
    observer.observe(p);
    return () => observer.disconnect();
  }, [text, editing]);
  return (
    <div className="board-summary">
      {editing && onChange ? (
        <textarea
          data-size-key={"summary:" + sceneId}
          aria-label="Scene summary"
          placeholder="Scene summary"
          rows={5}
          autoFocus
          value={text}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <p ref={ref} data-expanded={expanded}>
          {text || "No summary yet"}
        </p>
      )}
      <div>
        {!editing && over && (
          <button
            aria-expanded={expanded}
            onClick={() => {
              localStorage.setItem(key, String(!expanded));
              setExpanded(!expanded);
            }}
          >
            {expanded ? "Show less" : "Show more"}
          </button>
        )}
        {onChange && (
          <button onClick={() => edit(!editing)}>
            {editing ? "Done" : text ? "Edit summary" : "Add summary"}
          </button>
        )}
      </div>
    </div>
  );
}

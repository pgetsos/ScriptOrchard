// A page with one long list, built and opened by virtual.spec.ts.
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { Virtual, type VirtualList } from "../src/Virtual.tsx";

type Item = { id: string; n: number; text: string };
const item = (n: number): Item => ({
  id: "row-" + n,
  n,
  // Between one and nine lines, so estimates are often wrong.
  text: Array.from({ length: 1 + ((n * 7) % 9) }, () => "Line " + n).join("\n"),
});
const query = new URLSearchParams(location.search);
const total = Number(query.get("rows") ?? 5000);
const inner = query.has("inner");

function Page() {
  const [items, setItems] = useState(() =>
    Array.from({ length: total }, (_, i) => item(i + 1)),
  );
  const [search, find] = useState("");
  const [above, setAbove] = useState(0);
  const list = useRef<VirtualList>(null);
  Object.assign(window, {
    reveal: (n: number) =>
      list.current!.reveal("row-" + n, {
        found: (row) =>
          row.querySelector("textarea")!.focus({ preventScroll: true }),
      }),
    add: (n: number) => {
      flushSync(() => setItems((old) => [...old, item(n)]));
      list.current!.reveal("row-" + n);
    },
    revealThenAdd: (n: number) => {
      list.current!.reveal("row-" + n);
      setItems((old) => [...old, item(n)]);
    },
    remove: (n: number) =>
      setItems((old) => old.filter((x) => x.id !== "row-" + n)),
    push: setAbove,
  });
  const shown = items.filter((x) => (x.n + " " + x.text).includes(search));
  const rows = (
    <Virtual
      ref={list}
      items={shown}
      itemKey={(x) => x.id}
      label="Lines"
      gap={8}
      estimate={60}
    >
      {(x) => (
        <section style={{ border: "1px solid", margin: "3px 0" }}>
          <h2 style={{ margin: "10px 0" }}>Row {x.n}</h2>
          <button>Open {x.n}</button>
          <textarea
            aria-label={"Text " + x.n}
            rows={x.text.split("\n").length}
            value={x.text}
            onChange={(e) =>
              setItems((old) =>
                old.map((y) =>
                  y.id === x.id ? { ...y, text: e.target.value } : y,
                ),
              )
            }
          />
        </section>
      )}
    </Virtual>
  );
  return (
    <main>
      <h1>Rows</h1>
      <label>
        Search
        <input value={search} onChange={(e) => find(e.target.value)} />
      </label>
      <div style={{ height: above }} />
      {inner ? (
        <div
          id="scroller"
          tabIndex={-1}
          style={{ height: 500, overflow: "auto" }}
        >
          {rows}
        </div>
      ) : query.has("closed") ? (
        <details>
          <summary>Show</summary>
          {rows}
        </details>
      ) : (
        rows
      )}
      <button>After the list</button>
    </main>
  );
}
createRoot(document.getElementById("app")!).render(<Page />);

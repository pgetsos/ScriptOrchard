import { useEffect, useRef, useState } from "react";
import { Minus, Plus, Trash2 } from "lucide-react";
import { ownText } from "./direction";
import { api, book, type Studio } from "./store";
import { id, type Entry, type Project } from "../shared/model";
import { FilePicker, sceneLabel } from "./ui";

/** World › Maps: Codex places pinned on a picture or a blank grid. */
const placeFirst = (a: Entry, b: Entry) => {
  const place = (e: Entry) =>
    /location|place|region|city|realm|world|building/i.test(e.category) ? 0 : 1;
  return (
    place(a) - place(b) ||
    a.category.localeCompare(b.category) ||
    a.title.localeCompare(b.title)
  );
};
export function Maps({ s }: { s: Studio }) {
  const [files, list] = useState<{ id: string; title: string }[]>([]),
    [error, fail] = useState(""),
    [place, choose] = useState(""),
    [pin, focus] = useState(""),
    [zoom, setZoom] = useState(1),
    [dragging, setDragging] = useState<{
      id: string;
      x: number;
      y: number;
    } | null>(null);
  const [said, say] = useState("");
  // The pin to focus as soon as it is on the map.
  const arrived = useRef("");
  const box = useRef<HTMLDivElement>(null);
  // Where a drag began. It counts as a click until it leaves the spot.
  const from = useRef({ x: 0, y: 0 });
  const moved = useRef(false);
  const viewer = s.user.role === "viewer";
  useEffect(() => {
    api("media")
      .then(list)
      .catch((e) => fail(e.message));
  }, []);
  useEffect(() => {
    if (!place) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        choose("");
      }
    };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  }, [place]);
  const maps = s.p.maps || [];
  const active = s.view("Maps", "");
  const map = maps.find((m) => m.id === active) || maps[0];
  const entry = (key: string) => s.p.entries.find((e) => e.id === key);
  function edit(fn: (m: NonNullable<Project["maps"]>[number]) => void) {
    s.update((p) => {
      const m = p.maps?.find((m) => m.id === map.id);
      if (m) fn(m);
    });
  }
  const selected = map?.pins.find((x) => x.id === pin);
  function add(image = "", title = "New map") {
    const key = id();
    s.update((p) => (p.maps ??= []).push({ id: key, image, title, pins: [] }));
    s.setView("Maps", key);
  }
  function put(x: number, y: number) {
    const key = id();
    edit((m) => m.pins.push({ id: key, place, x, y }));
    choose("");
    focus(key);
    return key;
  }
  function move(key: string, x: number, y: number) {
    edit((m) => {
      const p = m.pins.find((y) => y.id === key);
      if (p) Object.assign(p, { x, y });
    });
  }
  const at = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return {
      x: Math.min(100, Math.max(0, ((e.clientX - r.left) * 100) / r.width)),
      y: Math.min(100, Math.max(0, ((e.clientY - r.top) * 100) / r.height)),
    };
  };
  const sorted = [...s.p.entries].sort(placeFirst);
  const cats = [...new Set(sorted.map((e) => e.category))];
  return (
    <section className="stack">
      <div className="flow">
        <h2 className="grow">World maps</h2>
        {!viewer && (
          <FilePicker
            label="Import map image"
            accept="image/png,image/jpeg,image/webp"
            disabled={viewer}
            onFile={async (f) => {
              try {
                const item = await api(
                  "media?title=" + encodeURIComponent(f.name),
                  "POST",
                  f,
                );
                list([item, ...files]);
                add(item.id, item.title.replace(/\.[a-z]+$/i, ""));
                fail("");
              } catch (e: any) {
                fail(e.message);
              }
            }}
          />
        )}{" "}
        {!viewer && (
          <button className="secondary" disabled={viewer} onClick={() => add()}>
            <Plus /> Blank map
          </button>
        )}
      </div>
      {maps.length > 1 && (
        <div className="chips" role="group" aria-label="Maps">
          {maps.map((x) => (
            <button
              key={x.id}
              aria-pressed={x === map}
              onClick={() => {
                s.setView("Maps", x.id);
                focus("");
              }}
            >
              {x.title || "Untitled map"}
            </button>
          ))}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {!map ? (
        <div className="empty-state">
          <h3>Pin your places on a map</h3>
          <p>
            Upload a map image (PNG, JPEG or WebP, up to 64 MiB) or start from a
            blank grid, then pin Codex locations to it. Pins link to every scene
            set there.
          </p>
        </div>
      ) : (
        <>
          <div className="map-tools flow">
            <input
              aria-label="Map title"
              {...ownText(s.p)}
              value={map.title}
              disabled={viewer}
              onChange={(e) => edit((m) => (m.title = e.target.value))}
            />
            <select
              aria-label="Background"
              value={map.image}
              disabled={viewer}
              onChange={(e) => edit((m) => (m.image = e.target.value))}
            >
              <option value="">Blank grid</option>
              {files.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.title}
                </option>
              ))}
            </select>
            {!viewer && (
              <select
                aria-label="Add a pin"
                value={place}
                disabled={viewer}
                onChange={(e) => {
                  choose(e.target.value);
                  focus("");
                }}
              >
                <option value="">Add a pin…</option>
                {cats.map((c) => (
                  <optgroup key={c} label={c}>
                    {sorted
                      .filter((e) => e.category === c)
                      .map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.title}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            )}
            <div className="grow" />
            <div className="zoom" role="group" aria-label="Zoom">
              <button
                className="icon"
                aria-label="Zoom out"
                title="Zoom out"
                disabled={zoom <= 1}
                onClick={() => setZoom(Math.max(1, zoom - 0.5))}
              >
                <Minus />
              </button>
              <button
                className="secondary"
                title="Fit to width"
                onClick={() => setZoom(1)}
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                className="icon"
                aria-label="Zoom in"
                title="Zoom in"
                disabled={zoom >= 4}
                onClick={() => setZoom(Math.min(4, zoom + 0.5))}
              >
                <Plus />
              </button>
            </div>
          </div>
          {place && (
            <div className="pin-banner" role="status">
              <span>
                Click the map to place <strong>{entry(place)?.title}</strong>.
              </span>
              <button
                className="secondary"
                onClick={() => {
                  arrived.current = put(50, 50);
                  say("Placed in the middle. Move it with the arrow keys.");
                }}
              >
                Place in the middle
              </button>
              <button className="secondary" onClick={() => choose("")}>
                Cancel
              </button>
            </div>
          )}
          <div className="map-scroll">
            <div
              ref={box}
              className={"worldmap" + (place ? " pinning" : "")}
              style={{ width: zoom * 100 + "%" }}
              onClick={(e) => {
                if (!place || viewer) return;
                const { x, y } = at(e);
                put(x, y);
              }}
            >
              {map.image && (
                <img
                  alt={map.title}
                  draggable={false}
                  src={
                    "/api/media/" +
                    encodeURIComponent(map.image) +
                    "?book=" +
                    encodeURIComponent(book)
                  }
                />
              )}
              {map.pins.map((x) => {
                const live = dragging?.id === x.id ? dragging : x;
                return (
                  <button
                    key={x.id}
                    ref={(button) => {
                      if (!button || arrived.current !== x.id) return;
                      arrived.current = "";
                      button.focus();
                    }}
                    className="pin"
                    style={{ left: live.x + "%", top: live.y + "%" }}
                    aria-pressed={pin === x.id}
                    aria-describedby={viewer ? undefined : "pin-help"}
                    title={viewer ? undefined : "Drag to move"}
                    onPointerDown={(e) => {
                      if (viewer || place) return;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      moved.current = false;
                      from.current = { x: e.clientX, y: e.clientY };
                      setDragging({ id: x.id, x: x.x, y: x.y });
                    }}
                    onPointerMove={(e) => {
                      if (dragging?.id !== x.id) return;
                      moved.current ||=
                        Math.hypot(
                          e.clientX - from.current.x,
                          e.clientY - from.current.y,
                        ) > 3;
                      if (!moved.current) return;
                      setDragging({ id: x.id, ...at(e) });
                    }}
                    onPointerUp={() => {
                      if (dragging?.id === x.id && moved.current)
                        move(x.id, dragging.x, dragging.y);
                      setDragging(null);
                    }}
                    // The system took the touch over: the pin goes back.
                    onPointerCancel={() => {
                      moved.current = false;
                      setDragging(null);
                    }}
                    onKeyDown={(e) => {
                      const d = {
                        ArrowLeft: [-1, 0],
                        ArrowRight: [1, 0],
                        ArrowUp: [0, -1],
                        ArrowDown: [0, 1],
                      }[e.key];
                      if (!d || viewer) return;
                      e.preventDefault();
                      const step = e.shiftKey ? 5 : 0.5,
                        to = (v: number) => Math.min(100, Math.max(0, v));
                      const [px, py] = [
                        to(x.x + d[0] * step),
                        to(x.y + d[1] * step),
                      ];
                      move(x.id, px, py);
                      say(`${Math.round(px)}% across, ${Math.round(py)}% down`);
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!moved.current) focus(pin === x.id ? "" : x.id);
                      moved.current = false;
                    }}
                  >
                    <span aria-hidden="true">◆</span>{" "}
                    {entry(x.place)?.title || "Missing"}
                  </button>
                );
              })}
            </div>
          </div>
          {!viewer && (
            <small className="hint-text" id="pin-help">
              Drag a pin to move it, or use the arrow keys. Hold Shift for
              larger steps.
            </small>
          )}
          <span className="sr-only" role="status">
            {said}
          </span>
          {selected && (
            <div className="panel stack" aria-label="Pin details">
              <div className="flow">
                <button
                  className="link-entry grow"
                  onClick={() => s.showEntry(selected.place)}
                >
                  <strong>
                    {entry(selected.place)?.title || "Missing entry"}
                  </strong>
                </button>
                {!viewer && (
                  <button
                    className="danger"
                    disabled={viewer}
                    onClick={() => {
                      focus("");
                      s.undoable("Pin removed", (p) => {
                        const m = p.maps?.find((m) => m.id === map.id);
                        if (m)
                          m.pins = m.pins.filter((x) => x.id !== selected.id);
                      });
                    }}
                  >
                    <Trash2 /> Remove pin
                  </button>
                )}
              </div>
              {entry(selected.place)?.body && (
                <p className="excerpt">
                  {entry(selected.place)!.body.slice(0, 320)}
                </p>
              )}
              {(() => {
                const here = s.rows.filter(
                  (r) =>
                    r.scene.location === selected.place ||
                    (!!r.scene.location &&
                      r.scene.location === entry(selected.place)?.title),
                );
                return here.length ? (
                  <div className="flow">
                    <small>Scenes set here:</small>
                    {here.map((r) => (
                      <button
                        key={r.scene.id}
                        className="secondary"
                        onClick={() => s.go(r.scene.id)}
                      >
                        {sceneLabel(r)}
                      </button>
                    ))}
                  </div>
                ) : (
                  <small>No scenes use this location yet.</small>
                );
              })()}
            </div>
          )}
          <div className="flow">
            <div className="grow" />
            {!viewer && (
              <button
                className="danger"
                disabled={viewer}
                onClick={() => {
                  const gone = map.id;
                  s.setView("Maps", "");
                  s.undoable(
                    "Map removed. The image stays in your media library.",
                    (p) => {
                      p.maps = p.maps?.filter((x) => x.id !== gone);
                    },
                  );
                }}
              >
                <Trash2 /> Remove map
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

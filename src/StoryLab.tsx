import { useEffect, useState } from "react";
import { api, book, type Studio } from "./store";
import { id, outline, type Project } from "../server/model";
type Props = { s: Studio; tab: string };
export function StoryLab({ s, tab }: Props) {
  const { p, update } = s;
  const [person, pick] = useState(p.entries[0]?.id || "");
  const options = p.entries.map((e) => (
    <option key={e.id} value={e.id}>
      {e.title} · {e.category}
    </option>
  ));
  const entry = (k: string) => p.entries.find((x) => x.id === k);
  const name = (k: string) => entry(k)?.title || "Missing entry";
  const family = tab === "Family";
  const kinds = family
    ? ["Parent", "Partner", "Sibling", "Guardian"]
    : ["Alliance", "Rivalry", "Member", "Leader", "Treaty", "Debt", "Betrayal"];
  const links = (p.connections || []).filter((x) => kinds.includes(x.kind));
  const [target, to] = useState(""),
    [kind, type] = useState(kinds[0]),
    [note, text] = useState("");
  const chooser = (
    <select
      aria-label="Codex subject"
      value={person}
      onChange={(e) => pick(e.target.value)}
    >
      <option value="">Choose a Codex entry</option>
      {options}
    </select>
  );
  if (tab === "Maps") return <Maps s={s} />;
  if (tab === "Arcs & pacing")
    return (
      <>
        <Pacing s={s} />
        <section>
          <h2>Character arc</h2>
          {chooser}
          {entry(person) && (
            <>
              <ol>
                {s.rows.map((r) =>
                  entry(person)
                    ?.progression?.filter((x) => x.scene === r.scene.id)
                    .map((x) => (
                      <li key={x.id}>
                        <button onClick={() => s.go(r.scene.id)}>
                          {r.n}.{r.si + 1} {r.scene.title}
                        </button>{" "}
                        {x.body}
                      </li>
                    )),
                )}
              </ol>
              <select
                aria-label="Arc scene"
                value={target}
                onChange={(e) => to(e.target.value)}
              >
                <option value="">Choose a scene</option>
                {s.rows.map((r) => (
                  <option key={r.scene.id} value={r.scene.id}>
                    {r.n}.{r.si + 1} {r.scene.title}
                  </option>
                ))}
              </select>
              <input
                placeholder="What changed for this character?"
                value={note}
                onChange={(e) => text(e.target.value)}
              />
              <button
                disabled={!note || !target}
                onClick={() => {
                  update((p) =>
                    (p.entries.find((e) => e.id === person)!.progression ??=
                      []).push({ id: id(), scene: target, body: note }),
                  );
                  text("");
                }}
              >
                Add turning point
              </button>
            </>
          )}
        </section>
      </>
    );
  function children(key: string, seen: string[]): React.ReactNode {
    if (seen.includes(key)) return <small>Cycle · {name(key)}</small>;
    const descendants = links.filter(
      (x) => x.source === key && ["Parent", "Guardian"].includes(x.kind),
    );
    return (
      <li>
        <button onClick={() => pick(key)}>{name(key)}</button>
        {links
          .filter(
            (x) => x.kind === "Partner" && [x.source, x.target].includes(key),
          )
          .map((x) => (
            <span key={x.id}>
              {" "}
              + {name(x.source === key ? x.target : x.source)}
            </span>
          ))}
        {descendants.length > 0 && seen.length < 12 && (
          <ul>
            {descendants.map((x) => (
              <li key={x.id}>
                <small>{x.kind} of</small>
                <ul>{children(x.target, [...seen, key])}</ul>
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  }
  const roots = [
    ...new Set(
      links
        .filter(
          (l) =>
            !links.some(
              (x) =>
                ["Parent", "Guardian"].includes(x.kind) &&
                x.target === l.source,
            ),
        )
        .map((x) => x.source),
    ),
  ];
  return (
    <section className="stack">
      <h2>{family ? "Family tree" : "Factions and allegiances"}</h2>
      {p.entries.length < 2 && (
        <small>Add two Codex entries to connect them here.</small>
      )}
      <div className="twins">
        {chooser}
        <select
          aria-label="Relationship kind"
          value={kind}
          onChange={(e) => type(e.target.value)}
        >
          {kinds.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <select
          aria-label="Related entry"
          value={target}
          onChange={(e) => to(e.target.value)}
        >
          <option value="">Choose a relative or faction</option>
          {options}
        </select>
        <input
          value={note}
          onChange={(e) => text(e.target.value)}
          placeholder="Context or stakes"
        />
      </div>
      <button
        disabled={
          !target ||
          !person ||
          person === target ||
          links.some(
            (x) =>
              x.source === person && x.target === target && x.kind === kind,
          )
        }
        onClick={() => {
          update((p) =>
            (p.connections ??= []).push({
              id: id(),
              source: person,
              target,
              kind,
              note,
            }),
          );
          text("");
        }}
      >
        Connect entries
      </button>
      {family && (
        <div className="tree">
          {(roots.length ? roots : [person]).map((k) => (
            <ul key={k}>{children(k, [])}</ul>
          ))}
        </div>
      )}
      {links
        .slice()
        .sort(
          (a, b) =>
            Number(b.source === person || b.target === person) -
            Number(a.source === person || a.target === person),
        )
        .map((x) => (
          <div key={x.id} className="flow">
            <button onClick={() => pick(x.source)}>{name(x.source)}</button>
            <strong>{x.kind} →</strong>
            <button onClick={() => pick(x.target)}>{name(x.target)}</button>
            <small>{x.note}</small>
            <button
              onClick={() =>
                update(
                  (p) =>
                    (p.connections = p.connections!.filter(
                      (r) => r.id !== x.id,
                    )),
                )
              }
            >
              Disconnect
            </button>
          </div>
        ))}
    </section>
  );
}
function Maps({ s }: { s: Studio }) {
  const [files, list] = useState<{ id: string; title: string }[]>([]),
    [error, fail] = useState(""),
    [active, set] = useState(""),
    [place, choose] = useState(""),
    [pin, focus] = useState("");
  useEffect(() => {
    api("media")
      .then(list)
      .catch((e) => fail(e.message));
  }, []);
  const maps = s.p.maps || [],
    map = maps.find((m) => m.id === active) || maps[0],
    entry = (key: string) => s.p.entries.find((e) => e.id === key);
  function edit(fn: (m: NonNullable<Project["maps"]>[number]) => void) {
    s.update((p) => fn(p.maps!.find((m) => m.id === map.id)!));
  }
  const selected = map?.pins.find((x) => x.id === pin);
  function add(image = "", title = "New map") {
    const key = id();
    s.update((p) => (p.maps ??= []).push({ id: key, image, title, pins: [] }));
    set(key);
  }
  return (
    <section className="stack">
      <h2>World maps</h2>
      <div className="flow">
        {maps.map((x) => (
          <button key={x.id} aria-pressed={x === map} onClick={() => set(x.id)}>
            {x.title}
          </button>
        ))}
        <button onClick={() => add()}>New map</button>
      </div>
      <label>
        Import map image · up to 64 MiB
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            try {
              const item = await api(
                "media?title=" + encodeURIComponent(f.name),
                "POST",
                f,
              );
              list([item, ...files]);
              add(item.id, item.title);
              fail("");
            } catch (e: any) {
              fail(e.message);
            }
          }}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      {map && (
        <>
          <div className="twins">
            <input
              aria-label="Map title"
              value={map.title}
              onChange={(e) => edit((m) => (m.title = e.target.value))}
            />
            <select
              aria-label="Background"
              value={map.image}
              onChange={(e) => edit((m) => (m.image = e.target.value))}
            >
              <option value="">Grid</option>
              {files.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.title}
                </option>
              ))}
            </select>
          </div>
          <label>
            Choose a place, then click the map to pin it
            <select value={place} onChange={(e) => choose(e.target.value)}>
              <option value="">Browse pins</option>
              {s.p.entries.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title} · {e.category}
                </option>
              ))}
            </select>
          </label>
          <div
            className="worldmap"
            onClick={(e) => {
              if (!place) return;
              const box = e.currentTarget.getBoundingClientRect(),
                key = id();
              edit((m) =>
                m.pins.push({
                  id: key,
                  place,
                  x: ((e.clientX - box.left) * 100) / box.width,
                  y: ((e.clientY - box.top) * 100) / box.height,
                }),
              );
              choose("");
              focus(key);
            }}
          >
            {map.image && (
              <img
                alt={map.title}
                src={
                  "/api/media/" +
                  encodeURIComponent(map.image) +
                  "?book=" +
                  encodeURIComponent(book)
                }
              />
            )}
            {map.pins.map((x) => (
              <button
                key={x.id}
                style={{ left: x.x + "%", top: x.y + "%" }}
                aria-pressed={pin === x.id}
                onClick={(e) => {
                  e.stopPropagation();
                  focus(x.id);
                }}
              >
                ◆ {entry(x.place)?.title || "Missing"}
              </button>
            ))}
          </div>
          {selected && (
            <div>
              <button onClick={() => s.open("Codex entry", selected.place)}>
                {entry(selected.place)?.title}
              </button>
              {entry(selected.place)?.body.slice(0, 320)}
              {s.rows
                .filter(
                  (r) =>
                    r.scene.location === selected.place ||
                    (r.scene.location === entry(selected.place)?.title &&
                      !!r.scene.location),
                )
                .map((r) => (
                  <button key={r.scene.id} onClick={() => s.go(r.scene.id)}>
                    {r.n}.{r.si + 1} {r.scene.title}
                  </button>
                ))}
              <button
                onClick={() =>
                  edit((m) => (m.pins = m.pins.filter((x) => x.id !== pin)))
                }
              >
                Remove pin
              </button>
            </div>
          )}
          <button
            onClick={() => {
              if (
                confirm("Remove map and pins? The image stays in the library.")
              )
                s.update(
                  (p) => (p.maps = p.maps!.filter((x) => x.id !== map.id)),
                );
            }}
          >
            Remove map
          </button>
        </>
      )}
    </section>
  );
}
function Pacing({ s }: { s: Studio }) {
  const { rows, p, update } = s;
  const [key, set] = useState(s.row.scene.id);
  const pos = (id: string) => rows.findIndex((r) => r.scene.id === id);
  const options = rows.map((r) => (
    <option key={r.scene.id} value={r.scene.id}>
      {r.n}.{r.si + 1} {r.scene.title}
    </option>
  ));
  const row = rows[pos(key)] || s.row;
  return (
    <>
      <section>
        <h2>Tension and emotional tone</h2>
        <svg className="pace" viewBox="0 0 640 164">
          {[12, 82, 152].map((y) => (
            <path
              key={y}
              d={"M10 " + y + " h620"}
              stroke="currentColor"
              opacity=".18"
            />
          ))}
          {(["tension", "emotion"] as const).map((field, j) => {
            const points = rows.map(({ scene }, i) => [
              12 + (i * 616) / Math.max(1, rows.length - 1),
              152 - 14 * (scene[field] ?? 5),
            ]);
            return (
              <g key={field} color={j ? "#5cc4b2" : "#dd9664"}>
                <polyline
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  points={points.map((x) => x.join(",")).join(" ")}
                />
                {points.map(([x, y], i) => (
                  <circle
                    key={i}
                    cx={x}
                    cy={y}
                    r={row === rows[i] ? 5 : 3}
                    fill="currentColor"
                    onClick={() => set(rows[i].scene.id)}
                  >
                    <title>
                      {rows[i].scene.title} · {field}
                    </title>
                  </circle>
                ))}
              </g>
            );
          })}
        </svg>
        <select
          aria-label="Pacing scene"
          value={row.scene.id}
          onChange={(e) => set(e.target.value)}
        >
          {options}
        </select>
        {(["tension", "emotion"] as const).map((field, i) => (
          <label key={field} style={{ color: i ? "#5cc4b2" : "#dd9664" }}>
            {i ? "Tone · bleak to joyful" : "Tension · calm to intense"} ·{" "}
            {row.scene[field] ?? 5}
            <input
              type="range"
              min="0"
              max="10"
              value={row.scene[field] ?? 5}
              onChange={(e) =>
                update(
                  (p) =>
                    (outline(p).find((r) => r.scene.id === row.scene.id)!.scene[
                      field
                    ] = +e.target.value),
                )
              }
            />
          </label>
        ))}
      </section>
      <section>
        <h2>Foreshadowing</h2>
        {p.promises?.map((t) => {
          function edit(fields: object) {
            update((p) =>
              Object.assign(
                p.promises!.find((x) => x.id === t.id)!,
                fields,
              ),
            );
          }
          return (
            <div key={t.id} className="stack">
              <input
                value={t.title}
                placeholder="What is being set up?"
                onChange={(e) => edit({ title: e.target.value })}
              />
              <div className="twins">
                {(["setup", "payoff"] as const).map((k) => (
                  <label key={k}>
                    {k}
                    <select
                      value={t[k]}
                      onChange={(e) => edit({ [k]: e.target.value })}
                    >
                      <option value="">Unassigned</option>
                      {options}
                    </select>
                  </label>
                ))}
              </div>
              <strong>
                {pos(t.setup) < 0
                  ? "Missing setup"
                  : pos(t.payoff) < 0
                    ? "Unresolved"
                    : pos(t.payoff) <= pos(t.setup)
                      ? "Check scene order"
                      : "Paid off"}
              </strong>
              <button
                onClick={() =>
                  update(
                    (p) =>
                      (p.promises = p.promises!.filter((x) => x.id !== t.id)),
                  )
                }
              >
                Remove thread
              </button>
            </div>
          );
        })}
        <button
          onClick={() =>
            update((p) =>
              (p.promises ??= []).push({
                id: id(),
                title: "",
                setup: row.scene.id,
                payoff: "",
              }),
            )
          }
        >
          Add setup
        </button>
      </section>
    </>
  );
}

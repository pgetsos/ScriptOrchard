import { useEffect, useState } from "react";
import { sceneLabel, ask, notify } from "./ui";
import { book, type Studio } from "./store";
import {
  id,
  newAct,
  newChapter,
  newScene,
  outline,
  type Scene,
  type Project,
} from "../server/model";
import { diffWords } from "diff";
import { X, Plus, Menu, PanelLeft } from "lucide-react";
import DOMPurify from "dompurify";
const defaults = {
  theme: "Midnight",
  measure: 910,
  gutter: 7,
  paragraph: 1,
  highlight: "Off",
  manuscript: "m",
  game: "g",
  board: "b",
  world: "o",
  settings: "s",
  search: "h",
  exportFile: "e",
  font: "Literary",
  width: 310,
  panel: "Right",
  rail: "Left",
  chatSize: 360,
  line: 1.75,
  projects: "p",
  codex: "c",
  workshop: "w",
  shortcut: "k",
  focus: "f",
  tabs: true,
};
function config() {
  try {
    const saved = JSON.parse(localStorage.getItem("desk-v1") || "{}");
    const values = { ...defaults, ...saved } as typeof defaults;
    // Previously customized bindings take priority over new default keys.
    const used = new Set<string>();
    const ordered = [...keys].sort(
      (a, b) =>
        Number(Object.hasOwn(saved, b)) - Number(Object.hasOwn(saved, a)),
    );
    for (const name of ordered) {
      if (used.has(values[name])) values[name] = "";
      else used.add(values[name]);
    }
    return values;
  } catch {
    return defaults;
  }
}
function apply(c: typeof defaults) {
  const root = document.documentElement;
  root.dataset.theme =
    c.theme === "System"
      ? matchMedia("(prefers-color-scheme: dark)").matches
        ? "Midnight"
        : "Paper"
      : c.theme;
  root.dataset.highlight = c.highlight;
  root.style.setProperty("--measure", c.measure + "px");
  root.style.setProperty("--text-inset", c.gutter + "%");
  root.style.setProperty("--para-gap", c.paragraph + "em");
  root.dataset.panel = c.panel;
  root.dataset.rail = c.rail;
  root.style.setProperty("--chat-size", c.chatSize + "px");
  root.style.setProperty(
    "--reader",
    c.font === "Literary"
      ? "var(--serif)"
      : c.font === "Mono"
        ? "Consolas,monospace"
        : "system-ui,sans-serif",
  );
  root.style.setProperty("--leading", String(c.line));
  root.style.setProperty("--sidebar-size", c.width + "px");
  root.dataset.tabs = String(c.tabs);
}
const destinations = {
  manuscript: "Manuscript",
  board: "Board",
  world: "World",
  game: "Game",
  settings: "Settings",
  search: "Search",
  exportFile: "Export",
} as const;
const shortcuts = {
  shortcut: "Open review",
  focus: "Focus mode",
  projects: "Projects",
  codex: "Codex",
  workshop: "Workshop",
  ...destinations,
};
const keys = Object.keys(shortcuts) as (keyof typeof shortcuts)[];
apply(config());
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () =>
  apply(config()),
);
export function Preferences({ s }: { s: Studio }) {
  const [c, set] = useState(config);
  function change(p: Partial<typeof defaults>) {
    const value = { ...c, ...p };
    localStorage.setItem("desk-v1", JSON.stringify(value));
    set(value);
    apply(value);
  }
  return (
    <details>
      <summary>Layout, theme and shortcuts</summary>
      <div className="stack">
        {(["theme", "font", "rail", "panel"] as const).map((key) => (
          <label key={key}>
            {
              {
                theme: "Theme",
                font: "Manuscript font",
                panel: "Assistant position",
                rail: "Sidebar position",
              }[key]
            }
            <select
              aria-label={key}
              value={c[key]}
              onChange={(e) => change({ [key]: e.target.value })}
            >
              {{
                theme: ["System", "Midnight", "Paper", "Forest"],
                font: ["Literary", "Sans", "Mono"],
                panel: ["Left", "Right"],
                rail: ["Left", "Right"],
              }[key].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
        ))}
        <label>
          Autosave interval
          <select
            defaultValue={localStorage.getItem("autosave-ms") || "750"}
            onChange={(e) =>
              localStorage.setItem("autosave-ms", e.target.value)
            }
          >
            {[300, 750, 1500, 3000, 5000, 10000].map((n) => (
              <option key={n} value={n}>
                {n / 1000} seconds
              </option>
            ))}
          </select>
        </label>
        <label>
          Highlight while writing
          <select
            value={c.highlight}
            onChange={(e) => change({ highlight: e.target.value })}
          >
            {["Off", "Paragraph", "Sentence"].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        {(
          [
            ["measure", "Editor width", 520, 1200, 10, "px"],
            ["gutter", "Side margins", 2, 20, 1, "%"],
            ["paragraph", "Paragraph spacing", 0, 2, 0.1, "em"],
          ] as const
        ).map(([k, title, min, max, step, unit]) => (
          <label key={k}>
            {title} · {c[k]}
            {unit}
            <input
              type="range"
              min={min}
              max={max}
              step={step}
              value={c[k]}
              onChange={(e) => change({ [k]: Number(e.target.value) })}
            />
          </label>
        ))}
        <label>
          Line spacing
          <input
            type="range"
            min="1.2"
            max="2.4"
            step=".05"
            value={c.line}
            onChange={(e) => change({ line: +e.target.value })}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={!s.sidebarCollapsed}
            onChange={(e) => s.collapseSidebar(!e.target.checked)}
          />
          Show destination names in the desktop sidebar
        </label>
        <label>
          Outline width
          <input
            type="range"
            min="230"
            max="460"
            value={c.width}
            onChange={(e) => change({ width: +e.target.value })}
          />
        </label>
        <label>
          Assistant width
          <input
            type="range"
            min="280"
            max="520"
            value={c.chatSize}
            onChange={(e) => change({ chatSize: +e.target.value })}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={c.tabs}
            onChange={(e) => change({ tabs: e.target.checked })}
          />
          Show scene tabs
        </label>
        {keys
          .filter((k) => k !== "game" || s.gameTools)
          .map((k) => (
            <label key={k}>
              {shortcuts[k]} · Ctrl + Alt +
              <input
                maxLength={1}
                value={c[k]}
                onFocus={(e) => e.target.select()}
                onChange={(e) => {
                  const key = e.target.value.toLowerCase();
                  if (
                    key &&
                    (!/^[a-z0-9]$/.test(key) ||
                      keys.some(
                        (name) =>
                          name !== k &&
                          (name !== "game" || s.gameTools) &&
                          c[name] === key,
                      ))
                  )
                    return notify("Choose an unused letter or number.");
                  change({
                    [k]: key,
                    ...(!s.gameTools && key && key === c.game
                      ? { game: "" }
                      : {}),
                  });
                }}
              />
            </label>
          ))}
        <button
          onClick={() => {
            change(defaults);
            s.collapseSidebar(false);
            s.showOutline(true);
          }}
        >
          Reset layout
        </button>
      </div>
    </details>
  );
}
export function SidebarToggle({ s }: { s: Studio }) {
  return (
    <button
      title="Toggle sidebar"
      aria-label={s.side ? "Hide sidebar" : "Show sidebar"}
      aria-expanded={s.side}
      aria-controls={s.side ? "navigation" : undefined}
      onClick={() => s.toggleSide(!s.side)}
    >
      {s.side ? <PanelLeft /> : <Menu />}
    </button>
  );
}
export function Tabs({
  s,
  showPalette,
}: {
  s: Studio;
  showPalette: (open: boolean) => void;
}) {
  const key = "tabs:" + book;
  const active = s.row.scene.id;
  const [tabs, set] = useState<string[]>(() =>
    JSON.parse(localStorage.getItem(key) || "[]"),
  );
  useEffect(() => {
    set((old) => (old.includes(active) ? old : [...old, active]));
  }, [active]);
  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(tabs));
  }, [key, tabs]);
  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || !e.altKey || s.modal || s.task) return;
      const c = config(),
        k = e.key.toLowerCase();
      const action = keys.find((name) => c[name] === k);
      if (action && Object.hasOwn(destinations, action)) {
        if (action === "game" && !s.gameTools) return;
        e.preventDefault();
        s.setFocus(false);
        const target = destinations[action as keyof typeof destinations];
        if (target === "Search") showPalette(true);
        else if (target === "Export" || target === "Settings") s.open(target);
        else s.jump(target);
      } else if (k === c.shortcut) {
        e.preventDefault();
        s.setFocus(false);
        s.jump("Review");
      } else if (k === c.projects || k === c.codex || k === c.workshop) {
        e.preventDefault();
        s.setFocus(false);
        if (k === c.projects) s.open("Projects");
        else s.jump(k === c.codex ? "Codex" : "Workshop");
      } else if (k === c.focus) {
        e.preventDefault();
        s.setFocus(!s.focus);
      }
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [s, showPalette]);
  useEffect(() => {
    document
      .querySelector(".docstrip [data-current=true]")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, tabs, s.page]);
  if (s.focus || s.page !== "Manuscript") return null;
  const live = tabs.flatMap((k) => s.rows.filter((r) => r.scene.id === k));
  return (
    <div className="docstrip">
      {live.map((r) => (
        <div
          key={r.scene.id}
          draggable
          onDragStart={(e) => e.dataTransfer.setData("text/scene", r.scene.id)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            const key = e.dataTransfer.getData("text/scene");
            if (!tabs.includes(key)) return;
            const next = tabs.filter((k) => k !== key);
            next.splice(tabs.indexOf(r.scene.id), 0, key);
            set(next);
          }}
          data-current={active === r.scene.id}
        >
          <button
            title="Shift-click to open alongside"
            onClick={(e) =>
              e.shiftKey && active !== r.scene.id
                ? s.splitWith(r.scene.id)
                : s.go(r.scene.id)
            }
          >
            {sceneLabel(r)}
          </button>
          {live.length > 1 && (
            <button
              title="Close scene tab"
              onClick={() => {
                const rest = live
                  .filter((x) => x.scene.id !== r.scene.id)
                  .map((x) => x.scene.id);
                set(rest);
                if (active === r.scene.id) s.go(rest.at(-1)!);
              }}
            >
              <X />
            </button>
          )}
        </div>
      ))}
      <button
        title="Open another scene"
        onClick={() => {
          s.setView("Sidebar", "Outline");
          if (innerWidth > 940) s.showOutline(true);
          s.toggleSide(true);
        }}
      >
        <Plus />
      </button>
      <button onClick={() => s.open("Drafts")}>
        {s.row.scene.tracking ? "Review edits" : "Drafts"}
      </button>
    </div>
  );
}
function text(scene: { body: string; html: boolean }) {
  return scene.html
    ? DOMPurify.sanitize(scene.body, {
        RETURN_DOM: true,
        FORBID_TAGS: ["img", "svg", "style"],
      })?.textContent || ""
    : scene.body;
}
export function Drafts({ s }: { s: Studio }) {
  const scene = s.row.scene,
    t = scene.tracking;
  const [name, type] = useState("");
  function edit(fn: (scene: Scene) => void) {
    s.update((p) => fn(outline(p).find((r) => r.scene.id === scene.id)!.scene));
  }
  const copy = (title: string) => ({
    id: id(),
    title,
    body: scene.body,
    html: scene.html,
  });
  return (
    <div className="stack">
      <h3>{scene.title || "Current scene"}</h3>
      {t ? (
        <>
          <small>
            Tracking since {t.date} · started by {t.author}. Review words
            individually or decide on the entire scene.
          </small>
          <Hunks scene={scene} edit={edit} />
          <p className="preserve">
            {diffWords(text(t), text(scene), { timeout: 300 })?.map((d, i) =>
              d.added ? (
                <ins key={i}>{d.value}</ins>
              ) : d.removed ? (
                <del key={i}>{d.value}</del>
              ) : (
                d.value
              ),
            ) || "Large change. Compare the saved drafts."}
          </p>
          <button
            onClick={() =>
              edit((x) => {
                (x.drafts ??= []).push({
                  ...copy("Before review"),
                  body: t.body,
                  html: t.html,
                });
                delete x.tracking;
              })
            }
          >
            Accept changes
          </button>
          <button
            onClick={() =>
              edit((x) => {
                (x.drafts ??= []).push(copy("Rejected edits"));
                x.body = t.body;
                x.html = t.html;
                delete x.tracking;
              })
            }
          >
            Reject changes
          </button>
        </>
      ) : (
        <button
          onClick={() => {
            edit(
              (x) =>
                (x.tracking = {
                  author: s.user.name,
                  date: new Date().toISOString().slice(0, 10),
                  html: x.html,
                  body: x.body,
                }),
            );
            s.show("");
          }}
        >
          Track changes
        </button>
      )}
      <label>
        Draft name
        <input value={name} onChange={(e) => type(e.target.value)} />
      </label>
      <button
        disabled={!name.trim()}
        onClick={() => {
          edit((x) => (x.drafts ??= []).push(copy(name)));
          type("");
        }}
      >
        Save alternative draft
      </button>
      {scene.drafts?.map((d) => (
        <details key={d.id}>
          <summary>{d.title}</summary>
          <p className="preserve">{text(d)}</p>
          <button
            onClick={() =>
              edit((x) => {
                x.drafts!.push(copy("Before switching drafts"));
                x.body = d.body;
                x.html = d.html;
              })
            }
          >
            Use draft
          </button>
          <button
            className="danger"
            onClick={() =>
              s.undoable("Draft deleted", (p) => {
                const x = outline(p).find(
                  (r) => r.scene.id === scene.id,
                )!.scene;
                x.drafts = x.drafts!.filter((y) => y.id !== d.id);
              })
            }
          >
            Delete draft
          </button>
        </details>
      ))}
    </div>
  );
}
export function discard(p: Project, target: string) {
  const groups: [string, string, { id: string; title: string }[]][] = [
    ["Chat", "", p.chats],
    ["Codex entry", "", p.entries],
    ["Snippet", "", p.snippets],
    ["Act", "", p.acts],
  ];
  for (const a of p.acts) {
    groups.push(["Chapter", a.id, a.chapters]);
    for (const c of a.chapters) groups.push(["Scene", c.id, c.scenes]);
  }
  for (const [kind, parent, items] of groups) {
    const index = items.findIndex((i) => i.id === target);
    if (index < 0) continue;
    const [item] = items.splice(index, 1);
    (p.trash ??= []).unshift({
      id: id(),
      kind,
      parent,
      index,
      item: item as NonNullable<Project["trash"]>[number]["item"],
    });
    return;
  }
}
export function Trash({ s }: { s: Studio }) {
  return (
    <details>
      <summary>Trash · {s.p.trash?.length || 0}</summary>
      <small>
        Restore a deleted outline item, entry, chat or snippet. If its parent is
        missing, the current act or chapter is used.
      </small>
      {s.p.trash?.map((t) => (
        <div key={t.id} className="flow">
          <strong>
            {t.kind} · {t.item.title || "Untitled"}
          </strong>
          <button
            onClick={() =>
              s.update((p) => {
                const group = (
                  {
                    Chat: p.chats,
                    Snippet: p.snippets,
                    "Codex entry": p.entries,
                    Act: p.acts,
                    Chapter: (
                      p.acts.find((a) => a.id === t.parent) || p.acts[s.row.ai]
                    ).chapters,
                    Scene: (
                      p.acts
                        .flatMap((a) => a.chapters)
                        .find((c) => c.id === t.parent) ||
                      p.acts[s.row.ai].chapters[s.row.ci]
                    ).scenes,
                  } as Record<string, { id: string }[]>
                )[t.kind];
                if (!group || group.some((x) => x.id === t.item.id)) {
                  notify("This item already exists.", { tone: "error" });
                  return;
                }
                group.splice(t.index, 0, t.item);
                p.trash = p.trash!.filter((x) => x.id !== t.id);
              })
            }
          >
            Recover
          </button>
          <button
            className="danger"
            onClick={async () => {
              if (
                await ask({
                  title: "Delete permanently?",
                  body: "This item is removed from the trash and can’t be recovered.",
                  confirm: "Delete permanently",
                  danger: true,
                })
              )
                s.update(
                  (p) => (p.trash = p.trash!.filter((x) => x.id !== t.id)),
                );
            }}
          >
            Purge
          </button>
        </div>
      ))}
    </details>
  );
}
export function Structures({ s }: { s: Studio }) {
  const [kind, pick] = useState("Scene"),
    [title, name] = useState(""),
    [body, write] = useState("");
  return (
    <details>
      <summary>Scene, chapter and story templates</summary>
      <div className="stack">
        <select
          aria-label="Template type"
          value={kind}
          onChange={(e) => pick(e.target.value)}
        >
          <option>Scene</option>
          <option>Chapter</option>
        </select>
        <input
          placeholder="Outline template title"
          value={title}
          onChange={(e) => name(e.target.value)}
        />
        <textarea
          placeholder={
            kind === "Scene" ? "Scene beats" : "Scene titles, one per line"
          }
          value={body}
          onChange={(e) => write(e.target.value)}
        />
        <button
          disabled={!title.trim()}
          onClick={() => {
            s.update((p) =>
              (p.structures ??= []).push({ kind, title, body, id: id() }),
            );
            name("");
            write("");
          }}
        >
          Save outline template
        </button>
        {s.p.structures?.map((t) => (
          <div key={t.id} className="flow">
            <button
              onClick={() => {
                s.update((p) => {
                  const a = p.acts[s.row.ai];
                  if (t.kind === "Chapter") {
                    const c = newChapter();
                    c.title = t.title;
                    c.scenes = t.body
                      .split("\n")
                      .map((title) => ({ ...newScene(), title }));
                    a.chapters.push(c);
                  } else
                    a.chapters[s.row.ci].scenes.splice(s.row.si + 1, 0, {
                      ...newScene(),
                      title: t.title,
                      beats: t.body,
                    });
                });
                s.show("");
              }}
            >
              Insert {t.title}
            </button>
            <button
              onClick={() =>
                s.update(
                  (p) =>
                    (p.structures = p.structures!.filter((x) => x.id !== t.id)),
                )
              }
            >
              Forget template
            </button>
          </div>
        ))}
        {Object.entries({
          "Three acts": ["Setup", "Confrontation", "Resolution"],
          "Quest arc": ["Call", "Preparation", "Trial", "Choice", "Aftermath"],
        }).map(([name, labels]) => (
          <button
            key={name}
            onClick={() => {
              s.update((p) =>
                p.acts.push(...labels.map((title) => ({ ...newAct(), title }))),
              );
              s.show("");
            }}
          >
            Append {name}
          </button>
        ))}
      </div>
    </details>
  );
}

function patchWords(
  scene: { body: string; html: boolean },
  at: number,
  len: number,
  insert: string,
) {
  if (!scene.html) {
    scene.body = scene.body.slice(0, at) + insert + scene.body.slice(at + len);
    return;
  }
  const doc = DOMPurify.sanitize(scene.body, {
    RETURN_DOM: true,
    FORBID_TAGS: ["img", "svg", "style"],
  })!;
  function locate(n: number): [Node, number] {
    const walk = document.createTreeWalker(doc, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const size = node.nodeValue?.length || 0;
      if (n <= size) return [node, n];
      n -= size;
    }
    return [doc, doc.childNodes.length];
  }
  const range = document.createRange();
  range.setStart(...locate(at));
  range.setEnd(...locate(at + len));
  range.deleteContents();
  if (insert) range.insertNode(document.createTextNode(insert));
  scene.body = doc.innerHTML;
}
function Hunks({
  scene,
  edit,
}: {
  scene: Scene;
  edit: (fn: (scene: Scene) => void) => void;
}) {
  const before = scene.tracking!;
  const parts = diffWords(text(before), text(scene), { timeout: 250 }) || [];
  let left = 0,
    right = 0;
  const hunks = [];
  for (let i = 0; i < parts.length; i++) {
    const item = parts[i];
    if (!item.added && !item.removed) {
      left += item.value.length;
      right += item.value.length;
      continue;
    }
    const removed = item.removed ? item.value : "",
      added = item.added
        ? item.value
        : parts[i + 1]?.added
          ? parts[++i].value
          : "";
    hunks.push({ left, right, removed, added });
    left += removed.length;
    right += added.length;
  }
  return (
    <div className="stack">
      {hunks.slice(0, 75).map((h, i) => (
        <div className="flow" key={i}>
          <del>{h.removed}</del>
          <ins>{h.added}</ins>
          <button
            onClick={() =>
              edit((x) =>
                patchWords(x.tracking!, h.left, h.removed.length, h.added),
              )
            }
          >
            Accept edit
          </button>
          <button
            onClick={() =>
              edit((x) => patchWords(x, h.right, h.added.length, h.removed))
            }
          >
            Reject edit
          </button>
        </div>
      ))}
    </div>
  );
}
export function Handle({ chat = false }: { chat?: boolean }) {
  return (
    <div className="grip">
      <button
        title="Drag panel to either side"
        aria-label={chat ? "Switch assistant side" : "Switch sidebar side"}
        onClick={() => {
          const c = config(),
            key = chat ? "panel" : "rail";
          c[key] = c[key] === "Left" ? "Right" : "Left";
          apply(c);
          localStorage.setItem("desk-v1", JSON.stringify(c));
        }}
        draggable
        onDragEnd={(e) => {
          if (!e.clientX) return;
          const c = config();
          c[chat ? "panel" : "rail"] =
            e.clientX > innerWidth / 2 ? "Right" : "Left";
          apply(c);
          localStorage.setItem("desk-v1", JSON.stringify(c));
        }}
      >
        ⠿
      </button>
      <div
        role="separator"
        aria-orientation="vertical"
        title="Drag to resize"
        onPointerDown={(e) => {
          const grip = e.currentTarget,
            panel = grip.closest("aside")!,
            box = (
              chat ? panel : panel.querySelector(".outline-pane")!
            ).getBoundingClientRect(),
            initial = e.clientX;
          const c = config(),
            direction = c[chat ? "panel" : "rail"] === "Right" ? -1 : 1;
          grip.setPointerCapture(e.pointerId);
          grip.onpointermove = (ev) => {
            c[chat ? "chatSize" : "width"] = Math.round(
              Math.max(
                chat ? 280 : 230,
                Math.min(
                  chat ? innerWidth * 0.36 : Math.min(460, innerWidth * 0.28),
                  box.width + direction * (ev.clientX - initial),
                ),
              ),
            );
            apply(c);
          };
          grip.onlostpointercapture = () => {
            grip.onpointermove = null;
            localStorage.setItem("desk-v1", JSON.stringify(c));
          };
        }}
      />
    </div>
  );
}

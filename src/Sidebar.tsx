import { useEffect, useState, type ReactNode } from "react";
import {
  Wand2,
  Columns3,
  Gamepad2,
  ChartColumn,
  FolderOpen,
  File,
  BookOpen,
  CodeXml,
  MessageCircle,
  Settings,
  ChevronDown,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ListTree,
  Plus,
  Ellipsis,
  Globe,
} from "lucide-react";
import { categoryOrder } from "../shared/categories";
import { Part } from "./Boundary";
import { canMove, moveItem, moveNotice } from "./moves";
import { useNavigation } from "./navigation";
import { offers } from "./pages";
import { book, type Studio } from "./store";
import { sceneTitle } from "./ui";
import { Handle } from "./Workspace";

/** What is being dragged. Browsers only reveal it when it is dropped. */
let dragged = "";
function TreeRow({
  s,
  item,
  title,
  children,
  kind,
  expanded,
  active,
}: {
  s: Studio;
  item: { id: string };
  title: string;
  kind: string;
  children?: ReactNode;
  expanded?: boolean;
  active?: boolean;
}) {
  const treeKey = "outline:" + book + ":" + item.id;
  const [fold, collapse] = useState<boolean | undefined>(() => {
    const state = localStorage.getItem(treeKey);
    return state === null ? undefined : state === "true";
  });
  const { act, chapter, scene } = s.row;
  const holdsOpenScene = item.id === act.id || item.id === chapter.id;
  useEffect(() => {
    if (holdsOpenScene) collapse(false);
  }, [holdsOpenScene, scene.id]);
  const visible = fold === undefined ? expanded : !fold;
  const Icon = kind === "Scene" ? File : visible ? ChevronDown : ChevronRight;
  const [over, hover] = useState(false);
  const viewer = s.user.role === "viewer";
  return (
    <div className={"tree " + kind}>
      <div
        className={"branch " + (active ? "active" : "")}
        draggable={!viewer}
        data-over={over || undefined}
        onDragStart={(e) => {
          e.dataTransfer.setData("text/plain", item.id);
          dragged = item.id;
        }}
        onDragEnd={() => (dragged = "")}
        onDragOver={(e) => {
          if (viewer || !canMove(s.p, dragged, item.id)) return;
          e.preventDefault();
          hover(true);
        }}
        onDragLeave={() => hover(false)}
        onDrop={(e) => {
          e.preventDefault();
          hover(false);
          const from = e.dataTransfer.getData("text/plain");
          if (!viewer && canMove(s.p, from, item.id))
            s.undoable(moveNotice(s.p, from, item.id), (p) =>
              moveItem(p, from, item.id),
            );
        }}
      >
        <button
          title={title}
          aria-current={active ? "location" : undefined}
          aria-expanded={children ? visible : undefined}
          onClick={() =>
            children
              ? (localStorage.setItem(treeKey, String(!!visible)),
                collapse(!!visible))
              : s.go(item.id)
          }
        >
          <Icon />
          <span>{title}</span>
        </button>
        {!viewer && (
          <button title={"Edit " + title} onClick={() => s.open(kind, item.id)}>
            <Ellipsis />
          </button>
        )}
      </div>
      {children && visible && <div className="indent">{children}</div>}
    </div>
  );
}
function Lookup({ s }: { s: Studio }) {
  const [term, search] = useState("");
  const q = term.trim().toLowerCase();
  const records = [
    ...s.p.entries.map((e) => ({
      id: e.id,
      title: e.title,
      body: e.body,
      kind: "Codex entry",
      group: e.category,
      extra: [...e.aliases, ...e.tags],
    })),
    ...s.p.snippets.map((e) => ({
      id: e.id,
      title: e.title,
      body: e.body,
      kind: "Snippet",
      group: "Snippets",
      extra: [],
    })),
  ].filter((x) =>
    [x.title, x.body, x.group, ...x.extra].join(" ").toLowerCase().includes(q),
  );
  return (
    <div className="lookup">
      <input
        type="search"
        aria-label="Search references"
        placeholder="Search Codex and snippets"
        value={term}
        onChange={(e) => search(e.target.value)}
      />
      <div className="scroll outline">
        {!records.length && (
          <p>
            {q
              ? "No matching references."
              : "Keep characters, locations and notes beside your draft."}
          </p>
        )}
        {Array.from(new Set(records.map((x) => x.group)))
          .sort(categoryOrder(s.p))
          .map((group) => {
            const items = records.filter((x) => x.group === group);
            return (
              <details key={group} open>
                <summary>
                  {group} · {items.length}
                </summary>
                {items.map((x) => (
                  <button
                    key={x.kind + x.id}
                    onClick={() => s.open(x.kind, x.id)}
                  >
                    <strong>{x.title || "Untitled"}</strong>
                    <small>{x.body}</small>
                  </button>
                ))}
              </details>
            );
          })}
        {s.user.role !== "viewer" && (
          <>
            <button className="accent" onClick={() => s.open("Codex entry")}>
              <Plus /> New entry
            </button>
            <button className="accent" onClick={() => s.open("Snippet")}>
              <Plus /> New snippet
            </button>
          </>
        )}
      </div>
    </div>
  );
}
export function Sidebar({ s, drawer }: { s: Studio; drawer: boolean }) {
  const { p, open, row } = s;
  const lookup = s.view("Sidebar", "Outline") === "References";
  let n = 0;
  const { iconsOnly, showIconsOnly } = useNavigation(s);
  const rail = !drawer && iconsOnly;
  const hasOutline = s.page === "Manuscript" || s.page === "Board";
  const paneOpen = hasOutline && (drawer || s.outlineVisible);
  const toggleLabel = rail ? "Expand sidebar" : "Collapse sidebar";
  return (
    <aside
      className={"sidebar" + (rail ? " rail" : "")}
      id="navigation"
      aria-label="Workspace navigation"
    >
      {!drawer && (
        <div className="sidebar-heading">
          <Handle />
          {!rail && <strong>Workspace</strong>}
          <button
            title={toggleLabel}
            aria-label={toggleLabel}
            aria-expanded={!rail}
            onClick={() => showIconsOnly(!rail)}
          >
            {rail ? <ChevronsRight /> : <ChevronsLeft />}
          </button>
        </div>
      )}
      <nav aria-label="Sections">
        {[
          { title: "Manuscript", Icon: File },
          { title: "Codex", Icon: BookOpen },
          { title: "Snippets", Icon: CodeXml },
          { title: "Chats", Icon: MessageCircle },
          { title: "Board", Icon: Columns3 },
          { title: "World", Icon: Globe },
          ...(s.gameTools ? [{ title: "Game", Icon: Gamepad2 }] : []),
          { title: "Workshop", Icon: Wand2 },
          { title: "Review", Icon: ChartColumn },
        ]
          .filter(({ title }) => offers(s, title))
          .map(({ title, Icon }) => (
            <button
              key={title}
              aria-label={title}
              aria-current={title === s.page ? "page" : undefined}
              className={title === s.page ? "active" : ""}
              onClick={() => s.jump(title)}
              title={rail ? title : undefined}
            >
              <Icon aria-hidden="true" />
              <span>{title}</span>
            </button>
          ))}
        <button
          onClick={() => s.open("Projects")}
          aria-label="Projects"
          aria-current={s.page === "Projects" ? "page" : undefined}
          className={s.page === "Projects" ? "active" : ""}
          title={rail ? "Projects" : undefined}
        >
          <FolderOpen aria-hidden="true" />
          <span>Projects</span>
        </button>
        {hasOutline && !drawer && (
          <button
            className="outline-toggle"
            title={
              paneOpen
                ? "Hide outline and references"
                : "Show outline and references"
            }
            aria-label="Outline panel"
            aria-expanded={paneOpen}
            aria-controls={paneOpen ? "outline-pane" : undefined}
            onClick={() => s.showOutline(!paneOpen)}
          >
            <ListTree aria-hidden="true" />
            <span>Outline panel</span>
          </button>
        )}
      </nav>
      {paneOpen && (
        <div className="outline-pane" id="outline-pane">
          <div className="outline-title">
            <button
              aria-pressed={!lookup}
              onClick={() => s.setView("Sidebar", "Outline")}
            >
              Outline
            </button>
            <button
              aria-pressed={lookup}
              onClick={() => s.setView("Sidebar", "References")}
            >
              References
            </button>
            {s.user.role !== "viewer" && (
              <button
                title="Add to outline"
                onClick={() => open("Add to outline")}
              >
                <Plus />
              </button>
            )}
          </div>
          <Part title={lookup ? "References" : "Outline"} reset={lookup}>
            {lookup ? (
              <Lookup s={s} />
            ) : (
              <div className="scroll outline">
                {p.acts.map((a, i) => (
                  <TreeRow
                    key={a.id}
                    s={s}
                    item={a}
                    title={"Act " + (i + 1) + (a.title ? " — " + a.title : "")}
                    kind="Act"
                    expanded
                  >
                    {a.chapters.map((c) => (
                      <TreeRow
                        key={c.id}
                        s={s}
                        item={c}
                        title={
                          "Chapter " + ++n + (c.title ? ": " + c.title : "")
                        }
                        kind="Chapter"
                        expanded={row.chapter === c || n === 1}
                      >
                        {c.scenes.map((sc) => (
                          <TreeRow
                            key={sc.id}
                            s={s}
                            item={sc}
                            title={sceneTitle(sc)}
                            kind="Scene"
                            active={s.page === "Manuscript" && row.scene === sc}
                          />
                        ))}
                      </TreeRow>
                    ))}
                  </TreeRow>
                ))}
              </div>
            )}
          </Part>
        </div>
      )}
      <div className="settings">
        <button
          onClick={() => open("Settings")}
          aria-label="Settings"
          aria-current={s.page === "Settings" ? "page" : undefined}
          className={s.page === "Settings" ? "active" : ""}
          title={rail ? "Settings" : undefined}
        >
          <Settings aria-hidden="true" />
          <span>Settings</span>
        </button>
        <a href="/api/source" download title="Download application source code">
          Source code
        </a>
      </div>
    </aside>
  );
}

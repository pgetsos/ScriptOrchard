import { Handle } from "./Workspace";
import { CodexPage } from "./Codex";
import { sceneTitle } from "./ui";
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
  Search,
  Pin,
  Globe,
  Files,
  X,
} from "lucide-react";
import { type Chat, type Project } from "../shared/model";
import { categoryOrder } from "../shared/categories";
import { book, type Studio } from "./store";

export function move(p: Project, from: string, to: string) {
  for (const siblings of [
    p.acts,
    ...p.acts.map((a) => a.chapters),
    ...p.acts.flatMap((a) => a.chapters.map((c) => c.scenes)),
  ]) {
    const list: { id: string }[] = siblings;
    const i = list.findIndex((e) => e.id === from),
      j = list.findIndex((e) => e.id === to);
    if (i >= 0 && j >= 0) {
      list.splice(j, 0, ...list.splice(i, 1));
      return;
    }
  }
}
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
  return (
    <div className={"tree " + kind}>
      <div
        className={"branch " + (active ? "active" : "")}
        draggable
        onDragStart={(e) => e.dataTransfer.setData("text/plain", item.id)}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const from = e.dataTransfer.getData("text/plain");
          if (from) s.update((p) => move(p, from, item.id));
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
        <button title={"Edit " + title} onClick={() => s.open(kind, item.id)}>
          <Ellipsis />
        </button>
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
        <button className="accent" onClick={() => s.open("Codex entry")}>
          <Plus /> New entry
        </button>
        <button className="accent" onClick={() => s.open("Snippet")}>
          <Plus /> New snippet
        </button>
      </div>
    </div>
  );
}
export function Sidebar({ s, drawer }: { s: Studio; drawer: boolean }) {
  const { p, open, row } = s;
  const lookup = s.view("Sidebar", "Outline") === "References";
  let n = 0;
  const rail = !drawer && s.sidebarCollapsed;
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
            onClick={() => s.collapseSidebar(!rail)}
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
        ].map(({ title, Icon }) => (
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
            <button
              title="Add to outline"
              onClick={() => open("Add to outline")}
            >
              <Plus />
            </button>
          </div>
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
                      title={"Chapter " + ++n + (c.title ? ": " + c.title : "")}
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
export const chatTitle = (c: Chat) =>
  c.title || c.messages[0]?.content.slice(0, 74) || "Empty thread";
const byPin = (a: { pinned: boolean }, b: { pinned: boolean }) =>
  Number(b.pinned) - Number(a.pinned);
export function Library({ s }: { s: Studio }) {
  if (s.page === "Codex") return <CodexPage s={s} />;
  return <Collection key={s.page} s={s} />;
}
function Collection({ s }: { s: Studio }) {
  const { page, p, open } = s;
  const [search, query] = useState("");
  const match = (...v: string[]) =>
    v.join(" ").toLowerCase().includes(search.trim().toLowerCase());
  const snippets = p.snippets.filter((e) => match(e.title, e.body)).sort(byPin);
  const chats = p.chats
    .filter((e) => match(chatTitle(e), ...e.messages.map((m) => m.content)))
    .sort(byPin);
  const isSnip = page === "Snippets";
  const selected = p.snippets.find((e) => e.id === s.note);
  return (
    <div className="scroll library">
      <div className="filters">
        <label>
          <Search />
          <input
            type="search"
            aria-label={"Search " + page.toLowerCase()}
            placeholder={"Search " + page.toLowerCase()}
            value={search}
            onChange={(e) => query(e.target.value)}
          />
        </label>
        <button
          className="primary"
          onClick={() => (isSnip ? open("Snippet") : s.assistant(""))}
        >
          <Plus />
          {isSnip ? "New snippet" : "New chat"}
        </button>
      </div>
      {isSnip ? (
        <div className="pairs">
          <section>
            {snippets.map((e) => (
              <div key={e.id} className="snippet">
                <button
                  className="result"
                  onClick={() => open("Snippet", e.id)}
                >
                  <strong>
                    {e.pinned && <Pin />}
                    {e.title || "Untitled snippet"}
                  </strong>
                  <small>{e.date}</small>
                  <span>{e.body}</span>
                </button>
                <button title="Compare snippet" onClick={() => s.setNote(e.id)}>
                  <Files />
                </button>
              </div>
            ))}
          </section>
          {selected && (
            <section className="compare">
              <button title="Close comparison" onClick={() => s.setNote("")}>
                <X />
              </button>
              <h2>{selected.title}</h2>
              <p>{selected.body}</p>
            </section>
          )}
        </div>
      ) : (
        chats.map((c) => (
          <div className="snippet" key={c.id}>
            <button className="result" onClick={() => s.assistant(c.id)}>
              <strong>
                {c.pinned && <Pin />}
                {chatTitle(c)}
              </strong>
              <small>
                {c.date} · {c.messages.length} messages
              </small>
              <span>{c.messages.at(-1)?.content}</span>
            </button>
            <button title="Edit chat" onClick={() => open("Chat", c.id)}>
              <Ellipsis />
            </button>
          </div>
        ))
      )}
      {!(isSnip ? snippets : chats).length &&
        (search.trim() ? (
          <div className="library-empty" role="status">
            <Search />
            <h2>No matches</h2>
            <p>Try a different search.</p>
            <button onClick={() => query("")}>Clear filters</button>
          </div>
        ) : (
          <div className="library-empty">
            {isSnip ? <CodeXml /> : <MessageCircle />}
            <h2>
              {isSnip ? "Keep an idea for later" : "Start a conversation"}
            </h2>
            <p>
              {isSnip
                ? "Save alternate dialogue, scene ideas or a passage you cut. You can compare a snippet with your draft while you write."
                : "Open a new chat to explore a scene or check your story for inconsistencies. Conversations you save will appear here."}
            </p>
          </div>
        ))}
    </div>
  );
}

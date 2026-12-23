import { may } from "./access";
import { composing } from "./keys";
import { useEffect, useMemo, useRef, useState } from "react";
import { book, type Studio } from "./store";
import { leaveDraft, sceneLabel, showNotices } from "./ui";
import { settingsNavigation } from "./settingItems";
import { boardViews, gameTabs, offers, sections, worldTabs } from "./pages";
import { typedAhead } from "./typedAhead";

type Item = { group: string; label: string; hint?: string; run: () => void };

function items(s: Studio): Item[] {
  const list: Item[] = [];
  const go = (page: string) => (tab: string) => offers(s, page, tab);
  for (const name of sections.filter(
    (name) => (s.gameTools || name !== "Game") && offers(s, name),
  ))
    list.push({ group: "Go to", label: name, run: () => s.jump(name) });
  list.push({
    group: "Go to",
    label: "Projects",
    run: () => s.open("Projects"),
  });
  for (const t of worldTabs.filter(go("World")))
    list.push({
      group: "Go to",
      label: "World › " + t,
      run: () => s.jump("World", t),
    });
  if (offers(s, "Codex", "templates"))
    list.push({
      group: "Go to",
      label: "Codex › Templates",
      run: () => {
        s.jump("Codex");
        s.setEntry("templates");
      },
    });
  list.push({
    group: "Go to",
    label: "Codex › Categories",
    run: () => {
      s.jump("Codex");
      s.setEntry("categories");
    },
  });
  for (const t of ["Graph", "Family tree", "Hierarchy", "List"])
    list.push({
      group: "Go to",
      label: "World › Relationships › " + t,
      run: () => {
        s.setView("Relationships", t);
        s.jump("World", "Relationships");
      },
    });
  for (const v of boardViews.filter(go("Board")))
    list.push({
      group: "Go to",
      label: "Board › " + v,
      run: () => {
        s.setBoard({ ...s.board, view: v });
        s.jump("Board");
      },
    });
  if (s.gameTools)
    for (const t of gameTabs.filter(go("Game")))
      list.push({
        group: "Go to",
        label: "Game › " + t,
        run: () => s.jump("Game", t),
      });
  const write = s.user.role !== "viewer";
  if (write) {
    list.push(
      {
        group: "Actions",
        label: "New Codex entry",
        run: () => {
          s.jump("Codex");
          s.setEntry("new");
        },
      },
      { group: "Actions", label: "New snippet", run: () => s.open("Snippet") },
      {
        group: "Actions",
        label: "Proofread this scene",
        run: () => {
          s.jump("Manuscript");
          s.proofread(true);
        },
      },
      {
        group: "Actions",
        label: "Add scene, chapter or act",
        run: () => s.open("Add to outline"),
      },
      {
        group: "Actions",
        label: "Revision history",
        run: () => s.open("History"),
      },
    );
    if (s.gameTools)
      list.push({
        group: "Actions",
        label: "New dialogue",
        run: () => s.showLine("new"),
      });
  }
  list.push(
    {
      group: "Actions",
      label: "Import or export",
      run: () => s.open("Export"),
    },
    {
      group: "Actions",
      label: "Read full manuscript",
      run: () => s.open("Full manuscript"),
    },
    {
      group: "Actions",
      label: "Writing statistics",
      run: () => s.open("Writing statistics"),
    },
    ...(window.orchard
      ? []
      : [
          {
            group: "Actions",
            label: "Open the reading page",
            run: () => open("/read?book=" + encodeURIComponent(book)),
          },
        ]),
    ...(may(s, "comment")
      ? [
          {
            group: "Actions",
            label: "Comments",
            run: () => s.open("Comments"),
          },
        ]
      : []),
    { group: "Actions", label: "Settings", run: () => s.open("Settings") },
    { group: "Actions", label: "Recent messages", run: showNotices },
    {
      group: "Actions",
      label: "Find and replace",
      run: () => s.jump("Review"),
    },
  );
  const owner = s.user.role === "owner";
  const {
    sections: settingSections,
    label: sectionLabel,
    items: settingActions,
  } = settingsNavigation(owner, !!window.orchard, {
    viewer: !write,
    people: may(s, "people"),
  });
  for (const section of settingSections)
    list.push({
      group: "Go to",
      label: "Settings › " + sectionLabel(section),
      run: () => s.open("Settings", section),
    });
  for (const item of settingActions)
    list.push({
      group: "Settings",
      label: item.label,
      hint: "Settings › " + sectionLabel(item.section),
      run: () => {
        s.open("Settings", item.section);
        s.setView("Settings:focus", item.key);
      },
    });
  for (const r of s.rows)
    list.push({
      group: "Scenes",
      label: sceneLabel(r),
      hint: r.chapter.title || "Chapter " + r.n,
      run: () => s.go(r.scene.id),
    });
  for (const e of s.p.entries)
    list.push({
      group: "Codex",
      label: e.title || "Untitled entry",
      hint: [e.category, ...e.aliases].filter(Boolean).join(" · "),
      run: () => s.showEntry(e.id),
    });
  if (s.gameTools)
    for (const l of s.p.game?.lines || [])
      list.push({
        group: "Dialogue",
        label: (l.speaker || "Narration") + ": " + (l.text || "Empty line"),
        run: () => s.showLine(l.id),
      });
  for (const n of s.p.snippets)
    list.push({
      group: "Snippets",
      label: n.title || "Untitled snippet",
      run: () => {
        s.jump("Snippets");
        s.open("Snippet", n.id);
      },
    });
  return list;
}

function score(item: Item, words: string[]) {
  const label = item.label.toLowerCase();
  const all = (label + " " + (item.hint || "")).toLowerCase();
  if (!words.every((w) => all.includes(w))) return -1;
  const first = words[0] || "";
  return label.startsWith(first)
    ? 3
    : label.split(/[\s›:.]+/).some((w) => w.startsWith(first))
      ? 2
      : 1;
}

export function Palette({ s, close }: { s: Studio; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const searchLabel = s.gameTools
    ? "Search scenes, Codex, dialogue and actions"
    : "Search scenes, Codex and actions";
  const all = useMemo(() => items(s), [s]);
  const words = useMemo(
    () => query.toLowerCase().split(/\s+/).filter(Boolean),
    [query],
  );
  const results = useMemo(() => {
    if (!words.length)
      return all
        .filter((x) => x.group === "Go to" && !x.label.includes("›"))
        .concat(all.filter((x) => x.group === "Actions"));
    const ranked = all
      .map((item, i) => ({ item, i, rank: score(item, words) }))
      .filter((x) => x.rank > 0)
      .sort((a, b) => b.rank - a.rank || a.i - b.i);
    // Keep each group short so one long list cannot hide the others.
    const count: Record<string, number> = {};
    return ranked
      .filter(
        (x) => (count[x.item.group] = (count[x.item.group] || 0) + 1) <= 8,
      )
      .map((x) => x.item);
  }, [all, words]);
  const groups = [...new Set(results.map((r) => r.group))];
  const ordered = groups.flatMap((g) => results.filter((r) => r.group === g));
  useEffect(() => {
    const dialog = ref.current;
    const trigger = document.activeElement;
    dialog?.showModal();
    setQuery((old) => old + typedAhead());
    return () => {
      dialog?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    document
      .getElementById("palette-" + active)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);
  function run(item?: Item) {
    if (!item) return;
    close();
    // Let the dialog release focus before the destination takes it.
    requestAnimationFrame(() => {
      leaveDraft(s.modalDirty, () => {
        if (s.modal) s.show("");
        item.run();
      });
    });
  }
  let n = -1;
  return (
    <dialog
      ref={ref}
      className="palette"
      aria-label="Search and jump"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <input
        autoFocus
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-list"
        aria-activedescendant={ordered.length ? "palette-" + active : undefined}
        aria-label={searchLabel}
        placeholder={searchLabel + "…"}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (composing(e)) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const step = e.key === "ArrowDown" ? 1 : -1;
            setActive((a) => (a + step + ordered.length) % ordered.length);
          } else if (e.key === "Enter") {
            e.preventDefault();
            run(ordered[active]);
          }
        }}
      />
      <div className="palette-results" id="palette-list" role="listbox">
        {!ordered.length && (
          <p className="empty-state">Nothing matches “{query}”.</p>
        )}
        {groups.map((g) => (
          <div key={g} role="group" aria-label={g}>
            <h3 aria-hidden="true">{g}</h3>
            {results
              .filter((r) => r.group === g)
              .map((r) => {
                const i = ++n;
                return (
                  <button
                    key={g + r.label + i}
                    id={"palette-" + i}
                    role="option"
                    tabIndex={-1}
                    aria-selected={i === active}
                    onMouseMove={() => i !== active && setActive(i)}
                    onClick={() => run(r)}
                  >
                    <span>{r.label}</span>
                    {r.hint && <small>{r.hint}</small>}
                  </button>
                );
              })}
          </div>
        ))}
      </div>
      <footer aria-hidden="true">
        <span>
          <kbd>↑</kbd> <kbd>↓</kbd> to move
        </span>
        <span>
          <kbd>Enter</kbd> to open
        </span>
        <span>
          <kbd>Esc</kbd> to close
        </span>
      </footer>
    </dialog>
  );
}

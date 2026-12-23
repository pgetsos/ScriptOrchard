import { may } from "./access";
import { composing } from "./keys";
import { useEffect, useMemo, useRef, useState } from "react";
import { book, type Studio } from "./store";
import { leaveDraft, sceneLabel, showNotices } from "./ui";
import { settingsNavigation } from "./settingItems";
import { boardViews, gameTabs, offers, sections, worldTabs } from "./pages";
import { typedAhead } from "./typedAhead";
import { t } from "./i18n";

type Item = {
  group: string;
  label: string;
  hint?: string;
  /** The label in English. People may know a page by that name. */
  english?: string;
  run: () => void;
};
/** "World › Timeline", in both languages. */
const path = (...names: string[]) => ({
  label: names.map((x) => t(x)).join(" › "),
  english: names.join(" › "),
});
// i18n
const relationshipViews = ["Graph", "Family tree", "Hierarchy", "List"];

// i18n: group
function items(s: Studio): Item[] {
  const list: Item[] = [];
  const go = (page: string) => (tab: string) => offers(s, page, tab);
  for (const name of sections.filter(
    (name) => (s.gameTools || name !== "Game") && offers(s, name),
  ))
    list.push({ group: "Go to", ...path(name), run: () => s.jump(name) });
  list.push({
    group: "Go to",
    ...path("Projects"),
    run: () => s.open("Projects"),
  });
  for (const tab of worldTabs.filter(go("World")))
    list.push({
      group: "Go to",
      ...path("World", tab),
      run: () => s.jump("World", tab),
    });
  if (offers(s, "Codex", "templates"))
    list.push({
      group: "Go to",
      ...path("Codex", "Templates"),
      run: () => {
        s.jump("Codex");
        s.setEntry("templates");
      },
    });
  list.push({
    group: "Go to",
    ...path("Codex", "Categories"),
    run: () => {
      s.jump("Codex");
      s.setEntry("categories");
    },
  });
  for (const view of relationshipViews)
    list.push({
      group: "Go to",
      ...path("World", "Relationships", view),
      run: () => {
        s.setView("Relationships", view);
        s.jump("World", "Relationships");
      },
    });
  for (const v of boardViews.filter(go("Board")))
    list.push({
      group: "Go to",
      ...path("Board", v),
      run: () => {
        s.setBoard({ ...s.board, view: v });
        s.jump("Board");
      },
    });
  if (s.gameTools)
    for (const tab of gameTabs.filter(go("Game")))
      list.push({
        group: "Go to",
        ...path("Game", tab),
        run: () => s.jump("Game", tab),
      });
  const write = s.user.role !== "viewer";
  if (write) {
    list.push(
      {
        group: "Actions",
        label: t("New Codex entry"),
        run: () => {
          s.jump("Codex");
          s.setEntry("new");
        },
      },
      {
        group: "Actions",
        label: t("New snippet"),
        run: () => s.open("Snippet"),
      },
      {
        group: "Actions",
        label: t("Proofread this scene"),
        run: () => {
          s.jump("Manuscript");
          s.proofread(true);
        },
      },
      {
        group: "Actions",
        label: t("Add scene, chapter or act"),
        run: () => s.open("Add to outline"),
      },
      {
        group: "Actions",
        label: t("Revision history"),
        run: () => s.open("History"),
      },
    );
    if (s.gameTools)
      list.push({
        group: "Actions",
        label: t("New dialogue"),
        run: () => s.showLine("new"),
      });
  }
  list.push(
    {
      group: "Actions",
      label: t("Import or export"),
      run: () => s.open("Export"),
    },
    {
      group: "Actions",
      label: t("Read full manuscript"),
      run: () => s.open("Full manuscript"),
    },
    {
      group: "Actions",
      label: t("Writing statistics"),
      run: () => s.open("Writing statistics"),
    },
    ...(window.orchard
      ? []
      : [
          {
            group: "Actions",
            label: t("Open the reading page"),
            run: () => open("/read?book=" + encodeURIComponent(book)),
          },
        ]),
    ...(may(s, "comment")
      ? [
          {
            group: "Actions",
            label: t("Comments"),
            run: () => s.open("Comments"),
          },
        ]
      : []),
    { group: "Actions", label: t("Settings"), run: () => s.open("Settings") },
    { group: "Actions", label: t("Recent messages"), run: showNotices },
    {
      group: "Actions",
      label: t("Find and replace"),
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
      ...path("Settings", sectionLabel(section)),
      run: () => s.open("Settings", section),
    });
  for (const item of settingActions)
    list.push({
      group: "Settings",
      ...path(item.label),
      hint: path("Settings", sectionLabel(item.section)).label,
      run: () => {
        s.open("Settings", item.section);
        s.setView("Settings:focus", item.key);
      },
    });
  for (const r of s.rows)
    list.push({
      group: "Scenes",
      label: sceneLabel(r),
      hint: r.chapter.title || t("Chapter {n}", { n: r.n }),
      run: () => s.go(r.scene.id),
    });
  for (const e of s.p.entries)
    list.push({
      group: "Codex",
      label: e.title || t("Untitled entry"),
      hint: [e.category, ...e.aliases].filter(Boolean).join(" · "),
      run: () => s.showEntry(e.id),
    });
  if (s.gameTools)
    for (const l of s.p.game?.lines || [])
      list.push({
        group: "Dialogue",
        label:
          (l.speaker || t("Narration")) + ": " + (l.text || t("Empty line")),
        run: () => s.showLine(l.id),
      });
  for (const n of s.p.snippets)
    list.push({
      group: "Snippets",
      label: n.title || t("Untitled snippet"),
      run: () => {
        s.jump("Snippets");
        s.open("Snippet", n.id);
      },
    });
  return list;
}

/** People leave out accents when they search, and ς is a σ. */
const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll("ς", "σ");
function score(item: Item, words: string[]) {
  const labels = [item.label, item.english ?? ""].map(plain);
  const all = [...labels, plain(item.hint || "")].join(" ");
  if (!words.every((w) => all.includes(w))) return -1;
  const first = words[0] || "";
  return labels.some((label) => label.startsWith(first))
    ? 3
    : labels.some((label) =>
          label.split(/[\s›:.]+/).some((w) => w.startsWith(first)),
        )
      ? 2
      : 1;
}

export function Palette({ s, close }: { s: Studio; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const searchLabel = s.gameTools
    ? t("Search scenes, Codex, dialogue and actions")
    : t("Search scenes, Codex and actions");
  const all = useMemo(() => items(s), [s]);
  const words = useMemo(
    () => plain(query).split(/\s+/).filter(Boolean),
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
      aria-label={t("Search and jump")}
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
          <p className="empty-state">
            {t("Nothing matches “{query}”.", { query })}
          </p>
        )}
        {groups.map((g) => (
          <div key={g} role="group" aria-label={t(g)}>
            <h3 aria-hidden="true">{t(g)}</h3>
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
          <kbd>↑</kbd> <kbd>↓</kbd> {t("to move")}
        </span>
        <span>
          <kbd>Enter</kbd> {t("to open")}
        </span>
        <span>
          <kbd>Esc</kbd> {t("to close")}
        </span>
      </footer>
    </dialog>
  );
}

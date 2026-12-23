import type { Opening } from "./pages";
import { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import { actionOf } from "./desk";
import { keep, recallList } from "./local";
import { actionNames, type Action } from "./bindings";
import { book, type Studio } from "./store";
import { sceneLabel } from "./ui";
import { t } from "./i18n";

// Where each shortcut goes. Find, replace and save belong to other screens.
const pages: Partial<Record<Action, string>> = {
  manuscript: "Manuscript",
  board: "Board",
  world: "World",
  game: "Game",
  codex: "Codex",
  workshop: "Workshop",
  shortcut: "Review",
};
const dialogs: Partial<Record<Action, Opening>> = {
  settings: "Settings",
  exportFile: "Export",
  projects: "Projects",
};
const handled = actionNames.filter(
  (name) =>
    name in pages || name in dialogs || name === "search" || name === "focus",
);

/** Opens pages from the keyboard. */
function useNavigationKeys(s: Studio, showPalette: (open: boolean) => void) {
  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      if (s.modal || s.task || document.querySelector("dialog[open]")) return;
      const action = actionOf(
        e,
        handled.filter((name) => name !== "game" || s.gameTools),
      );
      if (!action) return;
      e.preventDefault();
      // The scene editor has formatting on some of the same keys.
      e.stopPropagation();
      if (action === "focus") return s.setFocus(!s.focus);
      s.setFocus(false);
      if (action === "search") showPalette(true);
      else if (dialogs[action]) s.open(dialogs[action]);
      else s.jump(pages[action]!);
    }
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  }, [s, showPalette]);
}

/** The scenes that are open, above the manuscript. */
export function Tabs({
  s,
  showPalette,
}: {
  s: Studio;
  showPalette: (open: boolean) => void;
}) {
  const key = "tabs:" + book;
  const active = s.row.scene.id;
  const [tabs, set] = useState(() => recallList(key));
  useNavigationKeys(s, showPalette);
  useEffect(() => {
    set((old) => (old.includes(active) ? old : [...old, active]));
  }, [active]);
  useEffect(() => keep(key, tabs), [key, tabs]);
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
            title={t("Shift-click to open alongside")}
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
              title={t("Close scene tab")}
              aria-label={t("Close scene tab {name}", { name: sceneLabel(r) })}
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
        title={t("Open another scene")}
        onClick={() => {
          s.setView("Sidebar", "Outline");
          if (innerWidth > 940) s.showOutline(true);
          s.toggleSide(true);
        }}
      >
        <Plus />
      </button>
      {s.user.role !== "viewer" && (
        <button className="drafts" onClick={() => s.open("Drafts")}>
          {s.row.scene.tracking ? t("Review edits") : t("Drafts")}
        </button>
      )}
    </div>
  );
}

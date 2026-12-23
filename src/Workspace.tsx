import { useRef } from "react";
import { Menu, PanelLeft } from "lucide-react";
import { changeDesk, defaultLooks, ranges, useDesk } from "./desk";
import { Resizer, useWindowWidth } from "./Resizer";
import type { Studio } from "./store";
import { t } from "./i18n";

// Parts of the frame around every page.

export function SidebarToggle({ s }: { s: Studio }) {
  return (
    <button
      data-sidebar-toggle=""
      title={t("Toggle sidebar")}
      aria-label={s.side ? t("Hide sidebar") : t("Show sidebar")}
      aria-expanded={s.side}
      aria-controls={s.side ? "navigation" : undefined}
      onClick={() => s.toggleSide(!s.side)}
    >
      {s.side ? <PanelLeft /> : <Menu />}
    </button>
  );
}

/** Moves a side panel to the other side, and changes its width. */
export function Handle({ chat = false }: { chat?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const desk = useDesk(),
    room = useWindowWidth();
  const side = chat ? "panel" : "rail",
    size = chat ? "chatSize" : "width";
  const [min, most] = ranges[size];
  const max = Math.max(
    min,
    Math.min(most, Math.floor(room * (chat ? 0.36 : 0.28))),
  );
  return (
    <div className="grip" ref={root}>
      <button
        title={t("Drag panel to either side")}
        aria-label={
          chat ? t("Switch assistant side") : t("Switch sidebar side")
        }
        onClick={() =>
          changeDesk({ [side]: desk[side] === "Left" ? "Right" : "Left" })
        }
        draggable
        onDragEnd={(e) => {
          if (!e.clientX) return;
          changeDesk({ [side]: e.clientX > innerWidth / 2 ? "Right" : "Left" });
        }}
      >
        ⠿
      </button>
      <Resizer
        label={chat ? t("Resize assistant") : t("Resize outline")}
        controls={chat ? undefined : "outline-pane"}
        value={desk[size]}
        min={min}
        max={max}
        usual={defaultLooks[size]}
        box={() => {
          const panel = root.current?.closest("aside");
          return chat ? panel : panel?.querySelector(".outline-pane");
        }}
        resize={(value) => changeDesk({ [size]: value })}
      />
    </div>
  );
}

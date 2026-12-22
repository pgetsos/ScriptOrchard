import { useRef } from "react";
import { Menu, PanelLeft } from "lucide-react";
import { changeDesk, defaultLooks, ranges, useDesk } from "./desk";
import { Resizer, useWindowWidth } from "./Resizer";
import type { Studio } from "./store";

// Parts of the frame around every page. The rest lives in its own file and is
// passed on here for the screens that already import it from this one.
export { Preferences } from "./Preferences";
export { Structures } from "./Structures";
export { Tabs } from "./Tabs";
export { Trash, discard } from "./Trash";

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
        title="Drag panel to either side"
        aria-label={chat ? "Switch assistant side" : "Switch sidebar side"}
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
        label={chat ? "Resize assistant" : "Resize outline"}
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

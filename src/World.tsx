import { Sections } from "./Sections";
import { Maps, Timeline } from "./StoryLab";
import { Relationships } from "./Relations";
import { worldTabs } from "./Palette";
import type { Studio } from "./store";
export function World({ s }: { s: Studio }) {
  const tab = s.view("World", "Timeline");
  return (
    <div className="game scroll world">
      <Sections
        name="World"
        items={worldTabs}
        value={worldTabs.includes(tab) ? tab : "Timeline"}
        select={(t) => s.setView("World", t)}
      />
      {tab === "Relationships" ? (
        <Relationships s={s} />
      ) : tab === "Maps" ? (
        <Maps s={s} />
      ) : (
        <Timeline s={s} />
      )}
    </div>
  );
}

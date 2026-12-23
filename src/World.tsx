import { Sections } from "./Sections";
import { Part } from "./Boundary";
import { Maps } from "./Maps";
import { Timeline } from "./StoryTimeline";
import { Relationships } from "./Relations";
import { worldTabs } from "./pages";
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
      <Part title={tab} reset={tab}>
        {tab === "Relationships" ? (
          <Relationships s={s} />
        ) : tab === "Maps" ? (
          <Maps s={s} />
        ) : (
          <Timeline s={s} />
        )}
      </Part>
    </div>
  );
}

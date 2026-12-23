import { Plus } from "lucide-react";
import { newAct, newChapter, newScene } from "../shared/model";
import { t } from "./i18n";
import type { Studio } from "./store";
import { Structures } from "./Structures";

export function AddToOutline({ s }: { s: Studio }) {
  const { update, row, go } = s;
  function add(type: "Act" | "Chapter" | "Scene") {
    const act = newAct(),
      chapter = newChapter(),
      scene = newScene();
    update((copy) => {
      const a = copy.acts[row.ai];
      if (type === "Act") copy.acts.push(act);
      if (type === "Chapter") a.chapters.push(chapter);
      if (type === "Scene")
        a.chapters[row.ci].scenes.splice(row.si + 1, 0, scene);
    });
    go(
      type === "Act"
        ? act.chapters[0].scenes[0].id
        : type === "Chapter"
          ? chapter.scenes[0].id
          : scene.id,
    );
    s.open(
      type,
      type === "Act" ? act.id : type === "Chapter" ? chapter.id : scene.id,
    );
  }
  return (
    <div className="stack">
      <Structures s={s} />
      {(["Scene", "Chapter", "Act"] as const).map((k, i) => (
        <button key={k} onClick={() => add(k)}>
          <Plus />
          {
            [
              t("Scene after the current scene"),
              t("Chapter in Act {n}", { n: row.ai + 1 }),
              t("Act at the end"),
            ][i]
          }
        </button>
      ))}
    </div>
  );
}

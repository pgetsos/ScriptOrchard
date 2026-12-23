import { BookOpen, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import type { Scene } from "../shared/model";
import { GoalMeter } from "./Goals";
import { SprintInFooter } from "./SprintWatch";
import type { Studio } from "./store";
import { plural, t } from "./i18n";

/** Word count, goals and the way to the scenes around this one. */
export function SceneFooter({
  s,
  scene,
  index,
  words,
}: {
  s: Studio;
  scene: Scene;
  index: number;
  words: number;
}) {
  const { rows, open, go } = s;
  return (
    <footer>
      <button
        title={t("Read full manuscript")}
        aria-label={plural(words, {
          one: "{n} word · Read full manuscript",
          other: "{n} words · Read full manuscript",
        })}
        onClick={() => open("Full manuscript")}
      >
        <BookOpen />
        {plural(words, { one: "{n} word", other: "{n} words" })} <ChevronDown />
      </button>
      <i />
      <span className="read">
        {plural(Math.ceil(words / 210), {
          one: "~{n} min read",
          other: "~{n} min read",
        })}
      </span>
      <i />
      <GoalMeter s={s} scene={scene} words={words} />
      <SprintInFooter s={s} />
      <div className="grow" />
      <button
        aria-label={t("Previous Scene")}
        disabled={!index}
        onClick={() => go(rows[index - 1].scene.id)}
      >
        <ChevronLeft className="mirror" />
        <span>{t("Previous Scene", {}, "button")}</span>
      </button>
      <i />
      <button
        aria-label={t("Next Scene")}
        disabled={index === rows.length - 1}
        onClick={() => go(rows[index + 1].scene.id)}
      >
        <span>{t("Next Scene", {}, "button")}</span>
        <ChevronRight className="mirror" />
      </button>
    </footer>
  );
}

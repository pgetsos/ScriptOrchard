import { BookOpen, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import type { Scene } from "../shared/model";
import { GoalMeter } from "./Goals";
import { SprintInFooter } from "./SprintWatch";
import type { Studio } from "./store";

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
        title="Read full manuscript"
        aria-label={
          words.toLocaleString() +
          (words === 1 ? " word" : " words") +
          " · Read full manuscript"
        }
        onClick={() => open("Full manuscript")}
      >
        <BookOpen />
        {words.toLocaleString()} {words === 1 ? "word" : "words"}{" "}
        <ChevronDown />
      </button>
      <i />
      <span className="read">~{Math.ceil(words / 210)} min read</span>
      <i />
      <GoalMeter s={s} scene={scene} words={words} />
      <SprintInFooter s={s} />
      <div className="grow" />
      <button
        aria-label="Previous Scene"
        disabled={!index}
        onClick={() => go(rows[index - 1].scene.id)}
      >
        <ChevronLeft className="mirror" />
        <span>Previous Scene</span>
      </button>
      <i />
      <button
        aria-label="Next Scene"
        disabled={index === rows.length - 1}
        onClick={() => go(rows[index + 1].scene.id)}
      >
        <span>Next Scene</span>
        <ChevronRight className="mirror" />
      </button>
    </footer>
  );
}

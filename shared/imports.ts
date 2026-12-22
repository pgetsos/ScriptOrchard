import type { Project } from "./model.ts";
import { actName, chapterName, sceneName } from "./scenes.ts";

/**
 * Exports have to call an untitled chapter something, such as "Chapter 3".
 * On the way back in, such a name becomes an empty title again, so the number
 * still follows the order when chapters move.
 */
export function forgetNames(p: Project) {
  let n = 0;
  for (const [i, a] of p.acts.entries()) {
    if (a.title === actName({ title: "" }, i)) a.title = "";
    for (const c of a.chapters) {
      if (c.title === chapterName({ title: "" }, ++n)) c.title = "";
      for (const [k, s] of c.scenes.entries())
        if (s.title === sceneName({ title: "" }, k)) s.title = "";
    }
  }
  return p;
}

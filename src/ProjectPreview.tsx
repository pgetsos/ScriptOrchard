import type { ReactNode } from "react";
import { outline, type Project } from "../shared/model";
import { Compare } from "./Planning";
import type { Studio } from "./store";

export const count = (n: number, one: string, many: string) =>
  n.toLocaleString() + " " + (n === 1 ? one : many);

/** What a file or an earlier version holds, before it replaces anything. */
export function ProjectPreview({
  s,
  project,
  before,
  children,
  back,
}: {
  s: Studio;
  project: Project;
  before?: ReactNode;
  children: ReactNode;
  back: () => void;
}) {
  return (
    <>
      <strong>{project.title}</strong>
      {before}
      <Compare gameTools={s.gameTools} before={project} after={s.p} />
      <p>
        {[
          count(outline(project).length, "scene", "scenes"),
          count(project.entries.length, "entry", "entries"),
          count(project.snippets.length, "snippet", "snippets"),
          count(project.chats.length, "chat", "chats"),
        ].join(" · ")}
      </p>
      {children}
      <button onClick={back}>Back</button>
    </>
  );
}
export const replaceNote =
  "This will replace your workspace. A copy of the current revision will remain in History. Existing shared Codex entries keep their current universe values.";

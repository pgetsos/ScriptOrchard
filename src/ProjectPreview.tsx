import type { ReactNode } from "react";
import { outline, type Project } from "../shared/model";
import { Compare } from "./Planning";
import type { Studio } from "./store";
import { plural, t } from "./i18n";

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
          plural(outline(project).length, {
            one: "{n} scene",
            other: "{n} scenes",
          }),
          plural(project.entries.length, {
            one: "{n} entry",
            other: "{n} entries",
          }),
          plural(project.snippets.length, {
            one: "{n} snippet",
            other: "{n} snippets",
          }),
          plural(project.chats.length, { one: "{n} chat", other: "{n} chats" }),
        ].join(" · ")}
      </p>
      {children}
      <button onClick={back}>{t("Back")}</button>
    </>
  );
}
// i18n
export const replaceNote =
  "This will replace your workspace. A copy of the current revision will remain in History. Existing shared Codex entries keep their current universe values.";

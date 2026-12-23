import type { Editor } from "@tiptap/core";
import type { Issue } from "./proofMarks";
import { MenuPanel } from "./ui";
import { openSynonyms, type WordAt } from "./wordAt";
import { t } from "./i18n";

/** Corrections for one marked word, next to it. */
export function ProofMenu({
  editor,
  issue,
  fixes,
  touch,
  word,
  fix,
  ignore,
  accept,
  leaveMenu,
  review,
}: {
  editor: Editor;
  issue: Issue;
  /** Undefined while they load. */
  fixes?: string[];
  touch: boolean;
  /** The word to offer synonyms for. */
  word?: WordAt;
  fix: (issue: Issue, text: string) => void;
  ignore: (issue: Issue) => void;
  accept: (issue: Issue, where: "project" | "general") => void;
  leaveMenu: (back?: boolean) => void;
  /** Opens the card for the whole scene, unless it is open. */
  review?: () => void;
}) {
  const corrections = (
    <>
      {fixes?.map((x) => (
        <button
          key={x}
          role="menuitem"
          className="proof-fix"
          onClick={() => {
            fix(issue, x);
            editor.view.focus();
          }}
        >
          {x.replace(/\s+/g, " ")}
        </button>
      ))}
      {!fixes?.length && (
        <small>
          {fixes ? t("No suggestions") : t("Looking for suggestions…")}
        </small>
      )}
    </>
  );
  const ignoreWord = (
    <button
      role="menuitem"
      onClick={() => {
        ignore(issue);
        leaveMenu();
      }}
    >
      {t("Ignore")}
    </button>
  );
  const addWord =
    issue.kind !== "grammar" &&
    (["project", "general"] as const).map((where) => (
      <button
        key={where}
        role="menuitem"
        onClick={() => {
          accept(issue, where);
          leaveMenu();
        }}
      >
        {where === "project"
          ? t("Add to project dictionary")
          : t("Add to general dictionary")}
      </button>
    ));
  return (
    <div className="menu proof-menu">
      <MenuPanel
        key={issue.from}
        label={t("Corrections for “{word}”", { word: issue.word })}
        anchor={() => {
          const from = editor.view.coordsAtPos(issue.from, 1),
            to = editor.view.coordsAtPos(issue.to, -1);
          return { ...from, right: to.right, bottom: to.bottom };
        }}
        start
        waiting={!fixes && issue.kind !== "name"}
        quiet={touch}
        close={leaveMenu}
      >
        <small>{issue.hint}</small>
        {/* A name belongs in a dictionary more often than it is misspelled. */}
        {issue.kind === "name" ? (
          <>
            {addWord}
            <hr />
            {corrections}
            <hr />
            {ignoreWord}
          </>
        ) : (
          <>
            {corrections}
            <hr />
            {ignoreWord}
            {addWord}
          </>
        )}
        {word && (
          <button
            role="menuitem"
            onClick={() => {
              leaveMenu(false);
              openSynonyms(editor, word);
            }}
          >
            {t("Synonyms")}
          </button>
        )}
        {review && (
          <button
            role="menuitem"
            onClick={() => {
              leaveMenu(false);
              review();
            }}
          >
            {t("Review this scene")}
          </button>
        )}
      </MenuPanel>
    </div>
  );
}

import { NodeSelection } from "@tiptap/pm/state";
import { EditorContent } from "@tiptap/react";
import { Ellipsis, Sparkles } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { pageEstimate } from "../shared/scriptLayout";
import { may } from "./access";
import { Inline } from "./Autocomplete";
import { textLanguage } from "./direction";
import { SceneFind, useSceneFind } from "./EditorFind";
import { insertMarkdown } from "./markdown";
import { CodexPicker } from "./Mentions";
import { Proofread } from "./Proofread";
import { SceneComments, useSceneComments } from "./SceneComments";
import { SceneFooter } from "./SceneFooter";
import { openOverview, previewScene } from "./SceneOverview";
import { SceneSummary, useSummary } from "./SceneSummary";
import { findScene } from "./sceneText";
import { SceneToolbar } from "./SceneToolbar";
import { docWords, useSavedPlace, useTypewriter } from "./sceneView";
import type { Studio } from "./store";
import { TextTools } from "./TextTools";
import { sceneLabel, sceneTitle } from "./ui";
import { useReadAloud } from "./useReadAloud";
import { useSceneEditor } from "./useSceneEditor";
import { openSynonyms, wordAt } from "./wordAt";
import { plural, t } from "./i18n";

const ReadAloud = lazy(() =>
  import("./ReadAloud").then((m) => ({ default: m.ReadAloud })),
);

/** One scene to write in, with its tools. `second` is the one beside it. */
export function SceneEditor({ s, second }: { s: Studio; second?: boolean }) {
  const { rows, go, update, open, focus, setFocus } = s;
  const index = second
    ? rows.findIndex((r) => r.scene.id === s.split)
    : s.index;
  const { scene, chapter, n } = rows[index];
  const { editor, dirty } = useSceneEditor(s, scene, second);
  const finding = useSceneFind(editor, !second);
  const aloud = useReadAloud(editor, scene.id, second);
  const summary = useSummary(s, scene, dirty);
  const comments = useSceneComments(s, scene, editor),
    writes = may(s, "write");
  const [inline, enableInline] = useState(false),
    [typewriter, center] = useState(
      () => localStorage.getItem("typewriter") === "on",
    );
  useSavedPlace(editor, scene.id, s.user.name);
  useTypewriter(editor, typewriter && focus);
  if (!editor) return null;
  const { selection } = editor.state,
    { from, to } = selection;
  // A picture or footnote that is selected is not a passage to rewrite.
  const original =
    selection instanceof NodeSelection
      ? ""
      : editor.state.doc.textBetween(from, to, "\n");
  const words = docWords(editor.state.doc),
    language = textLanguage(s.p);
  const compose = ({ summarize = false, continuation = false } = {}) => {
    const before = editor.state.doc;
    s.compose({
      // not translated: names of prompts
      title: summarize
        ? "Summarize scene"
        : continuation
          ? "Continue at cursor"
          : (s.prompts.find((p) => !p.chat)?.id ?? "Custom instruction"),
      instruction: continuation
        ? "The text before the cursor:\n" +
          before.textBetween(Math.max(0, from - 1200), from, "\n") +
          "\n\n" +
          s.promptBody("Continue at cursor") +
          "\nStart right after that text. Return only what comes next."
        : undefined,
      scene: scene.id,
      original: summarize ? undefined : original,
      accept:
        summarize || continuation || original.trim()
          ? (result) => {
              if (editor.isDestroyed || !editor.state.doc.eq(before))
                throw Error("The scene changed. Select the passage again.");
              if (summarize) {
                if (
                  findScene(s.latest.current, scene.id)?.summary !==
                  scene.summary
                )
                  throw Error("Summary changed");
                update((p) => (findScene(p, scene.id)!.summary = result));
                summary.show(true);
              } else insertMarkdown(editor, { from, to }, result);
            }
          : undefined,
    });
  };
  function toggleTypewriter() {
    localStorage.setItem("typewriter", typewriter ? "off" : "on");
    center(!typewriter);
    setFocus(!typewriter);
  }
  return (
    <div className="paper" onKeyDown={finding.onKeyDown}>
      {inline && <Inline s={s} editor={editor} scene={scene.id} />}
      <SceneToolbar
        s={s}
        editor={editor}
        second={second}
        inline={inline}
        toggleInline={() => enableInline(!inline)}
        typewriter={typewriter}
        toggleTypewriter={toggleTypewriter}
        comments={comments}
        find={() => finding.open(true)}
        readAloud={aloud.ask}
        compose={(continuation) => compose({ continuation })}
      />
      <SceneFind editor={editor} {...finding.bar} />
      {aloud.bar.open && (
        <Suspense fallback={null}>
          <ReadAloud
            s={s}
            editor={editor}
            scene={scene.id}
            second={second}
            asked={aloud.bar.asked}
            close={aloud.bar.close}
          />
        </Suspense>
      )}
      {second && (
        <select
          aria-label={t("Second scene")}
          value={scene.id}
          onChange={(e) => s.splitWith(e.target.value)}
        >
          {rows
            .filter((r) => r !== s.row)
            .map((r) => (
              <option key={r.scene.id} value={r.scene.id}>
                {sceneLabel(r)}
              </option>
            ))}
        </select>
      )}
      {original.trim() && (writes || comments.allowed) && (
        <div className="selection-bar" onMouseDown={(e) => e.preventDefault()}>
          {writes && (
            <button onClick={() => compose()}>
              <Sparkles />
              {t("Edit selection")}
            </button>
          )}
          {comments.allowed && (
            <button onClick={comments.ask}>{t("Comment")}</button>
          )}
          {editor.isEditable && wordAt(editor.state) && (
            <button onClick={() => openSynonyms(editor)}>
              {t("Synonyms")}
            </button>
          )}
        </div>
      )}
      <TextTools editor={editor} language={language.lang} />
      {summary.proposal && !summary.shown && (
        <button onClick={() => summary.show(true)}>
          {t("Review local summary")}
        </button>
      )}
      <div className="beside">
        <div
          className={
            "canvas " +
            (s.preset === "screen" ? "screenwriter " : "") +
            (typewriter && focus ? "typewriter" : "")
          }
        >
          <article>
            {s.preset === "screen" && <ScreenLength s={s} />}
            <div className="chapter">
              {s.preset === "screen"
                ? t("Sequence {n}", { n })
                : t("Chapter {n}", { n })}
            </div>
            <h1 lang={language.lang} dir="auto">
              <button onClick={() => open("Chapter", chapter.id)}>
                {chapter.title || t("Untitled chapter")}
              </button>
            </h1>
            <div className="ornament">
              <b />
            </div>
            <button
              lang={language.lang}
              dir="auto"
              className="scene-title"
              onClick={() => summary.show(!summary.shown)}
              aria-expanded={summary.shown}
              title={t("Toggle scene summary")}
            >
              {sceneTitle(scene)}
            </button>
            <button
              className="more"
              title={t("Scene options")}
              onClick={() => open("Scene", scene.id)}
            >
              <Ellipsis />
            </button>
            {summary.shown && (
              <SceneSummary
                s={s}
                scene={scene}
                summary={summary}
                summarize={() => compose({ summarize: true })}
              />
            )}
            {!focus && s.gameTools && (
              <div className="scene-links">
                <button onClick={() => openOverview(s, scene.id)}>
                  {t("Scene overview")}
                </button>
                {s.p.game?.lines.some((l) => l.scene === scene.id) && (
                  <button
                    onClick={() => {
                      const first = s.p.game?.lines.find(
                        (l) => l.scene === scene.id,
                      );
                      if (first) s.showLine(first.id);
                    }}
                  >
                    {t("Scene dialogue")}
                  </button>
                )}
                <button onClick={() => previewScene(s, scene.id)}>
                  {t("Scene storyboard")}
                </button>
              </div>
            )}
            <div className="prose" {...language} style={{ fontSize: s.size }}>
              <EditorContent editor={editor} />
              <CodexPicker editor={editor} entries={s.p.entries} />
            </div>
          </article>
        </div>
        {comments.shown && (
          <SceneComments
            s={s}
            scene={scene}
            from={from}
            quote={original}
            asked={comments.asked}
            sent={comments.sent}
            close={comments.close}
          />
        )}
      </div>
      {writes && (
        <Proofread
          s={s}
          editor={editor}
          second={second}
          next={
            rows[index + 1] ? () => go(rows[index + 1].scene.id) : undefined
          }
        />
      )}
      {!second && (
        <SceneFooter s={s} scene={scene} index={index} words={words} />
      )}
    </div>
  );
}

function ScreenLength({ s }: { s: Studio }) {
  const pages = pageEstimate(s.rows.map(({ scene }) => scene));
  return (
    <small>
      {plural(pages, {
        one: "Estimated script · {n} page · about {n} min",
        other: "Estimated script · {n} pages · about {n} min",
      })}
    </small>
  );
}

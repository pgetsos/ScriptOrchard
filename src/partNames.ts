import type { Act, Chapter, Scene } from "../shared/model";
import * as english from "../shared/scenes";
import { t } from "./i18n";

// Names of acts, chapters and scenes on the screen. Files that leave the studio
// use those of shared/scenes.ts, which are always in English.

/** The title of an act, or its number. */
export const actName = (act: Pick<Act, "title">, index: number) =>
  english.titleOf(act) || t("Act {n}", { n: index + 1 });
/** `n` counts chapters through the whole manuscript, as outline() does. */
export const chapterName = (chapter: Pick<Chapter, "title">, n: number) =>
  english.titleOf(chapter) || t("Chapter {n}", { n });
export const sceneName = (scene: Pick<Scene, "title">, index: number) =>
  english.titleOf(scene) || t("Scene {n}", { n: index + 1 });

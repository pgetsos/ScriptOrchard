// Personal settings belong to the signed-in writer, including viewers.
import type { Express } from "express";
import { isPreset } from "../../shared/presets.ts";
import { readPrompts } from "../../shared/prompts.ts";
import { changeWords } from "../../shared/dictionary.ts";
import type { Services } from "../app.ts";
import { json } from "../body.ts";
import { answer } from "../../shared/message.ts";

export function preferenceRoutes(app: Express, tools: Services) {
  const { access, preferences, store } = tools;
  app.put("/api/writing-tools", json("1kb"), (req, res) => {
    const { user } = res.locals;
    const choice =
      req.body?.preset ??
      (typeof req.body?.gameTools === "boolean"
        ? req.body.gameTools
          ? "all"
          : "writing"
        : null);
    if (req.body?.scope === "project") {
      const book = req.get("X-Project") || "main";
      if (!store.universe(book) || access.role(user, book) === "none")
        return res.sendStatus(403);
      if (req.body.preset === null)
        preferences.setPreset(user.name, null, book);
      else if (isPreset(choice)) preferences.setPreset(user.name, choice, book);
      else return res.sendStatus(400);
      return res.json({
        projectPreset: preferences.preset(user.name, book),
        defaultPreset: preferences.preset(user.name),
      });
    }
    if (!isPreset(choice)) return res.sendStatus(400);
    preferences.setPreset(user.name, choice);
    res.json({ gameTools: choice === "all", preset: choice });
  });
  app.put("/api/language", json("1kb"), (req, res) => {
    const language = req.body?.language;
    // The browser knows which languages there are, see src/languages.ts.
    if (
      language !== null &&
      !(
        typeof language === "string" &&
        /^[a-z]{2,3}(-[A-Za-z]{2,8})?$/.test(language)
      )
    )
      return res.sendStatus(400);
    preferences.setLanguage(res.locals.user.name, language);
    res.json({ language });
  });
  app.put("/api/prompts", json("8mb"), (req, res) => {
    const { preset, prompts } = req.body;
    if (!isPreset(preset)) return res.sendStatus(400);
    const { name } = res.locals.user;
    const lists = preferences.prompts(name);
    // Null returns to the defaults, which later versions may improve.
    if (prompts === null) delete lists[preset];
    else
      try {
        lists[preset] = readPrompts(prompts);
      } catch (error) {
        return res.status(400).json(answer(error));
      }
    preferences.setPrompts(name, lists);
    res.json({ prompts: lists });
  });
  app.put("/api/dictionary", json("512kb"), (req, res) => {
    const { name } = res.locals.user;
    // Changes rather than a whole list, so two open devices keep both edits.
    const words = changeWords(preferences.words(name), req.body);
    preferences.setWords(name, words);
    res.json({ words });
  });
}

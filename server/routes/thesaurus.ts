// English synonyms for whoever is signed in. The word comes in the body, so it
// doesn't end up in the logs of a proxy.
import type { Express } from "express";
import type { Services } from "../app.ts";
import { json } from "../body.ts";

const missing =
  "This server was installed without the thesaurus. Run npm run build, or use a release.";

export function thesaurusRoutes(app: Express, { thesaurus }: Services) {
  app.post("/api/thesaurus", json("1kb"), (req, res) => {
    const { word } = req.body;
    if (typeof word !== "string" || !word.trim() || word.length > 80)
      return res.status(400).json({ error: "Choose one word." });
    const meanings = thesaurus.find(word);
    if (!meanings) return res.status(501).json({ error: missing });
    res.json({ meanings });
  });
  app.get("/api/thesaurus/licence", (_req, res) => {
    res.json({ licence: thesaurus.licence() });
  });
}

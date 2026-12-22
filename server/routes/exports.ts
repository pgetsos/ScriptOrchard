// The manuscript, and the whole project, as files to download.
import type { Express } from "express";
import policy from "../../packaging/standalone/policy.json" with { type: "json" };
import { manuscript } from "../ai.ts";
import type { Services } from "../app.ts";
import { internalize } from "../media.ts";
import { pack } from "../portable.ts";
import { epub, pdf } from "../publish.ts";
import { word } from "../word.ts";

export function exportRoutes(app: Express, tools: Services) {
  const { db, store } = tools;
  const project = (book: string) => store.load(undefined, book)!.project;
  app.get("/api/pdf", async (req, res) => {
    res
      .attachment("Manuscript.pdf")
      .send(
        await pdf(project(res.locals.book), req.query.layout === "screenplay"),
      );
  });
  app.get("/api/epub", (_req, res) => {
    res.attachment("Manuscript.epub").send(epub(project(res.locals.book)));
  });
  app.get("/api/word", async (_req, res) => {
    res
      .attachment("Manuscript.docx")
      .send(await word(project(res.locals.book)));
  });
  app.get("/api/manuscript", (_req, res) => {
    res.attachment("manuscript.md").send(manuscript(project(res.locals.book)));
  });
  app.get("/api/backup", (_req, res) => {
    const { book } = res.locals;
    res
      .attachment("script-orchard.json")
      .json(internalize(db, book, project(book)));
  });
  app.get("/api/portable", (_req, res) => {
    const { book } = res.locals;
    try {
      const data = pack(db, book, project(book), policy.portableLimit - 128);
      res.set("Cache-Control", "no-store").type("application/json").send(data);
    } catch {
      res.status(400).json({
        error: "Check for missing media and the 128 MiB portable size limit.",
      });
    }
  });
}

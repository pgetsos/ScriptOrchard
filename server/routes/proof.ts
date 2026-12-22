import express, { type Express, type Response } from "express";
import { proofLimit, readLanguages } from "../../shared/languages.ts";
import type { Services } from "../app.ts";
import { ProofError } from "../proof-worker.ts";

export function proofRoutes(app: Express, { proofs, controller }: Services) {
  /** Answers with a check, or says why there is none. */
  async function proofed(
    res: Response,
    check: (who: string, signal: AbortSignal) => Promise<unknown>,
  ) {
    const ctl = controller(res);
    let answer;
    try {
      answer = await check(res.locals.user.name, ctl.signal);
    } catch (error) {
      if (!(error instanceof ProofError)) throw error;
      answer = { error: error.message };
      res.status(503);
    }
    // The writer left and needs no answer.
    if (res.destroyed) return;
    // The server is stopping. It still answers, and does not wait for more.
    if (ctl.signal.aborted) {
      res.set("Connection", "close");
      if (res.statusCode === 503)
        answer = { error: "The server is restarting. Retry shortly." };
    }
    res.json(answer);
  }
  app.post("/api/proof", express.json({ limit: "2mb" }), (req, res) => {
    const { text, ignore, languages, before } = req.body ?? {};
    return proofed(res, (who, signal) =>
      proofs.review(
        [
          String(text ?? "").slice(0, proofLimit),
          Array.isArray(ignore) ? ignore.slice(0, 20000).map(String) : [],
          readLanguages(languages),
          readLanguages(before),
        ],
        who,
        signal,
      ),
    );
  });
  app.post("/api/proof/word", express.json({ limit: "2kb" }), (req, res) => {
    const { word, lang } = req.body ?? {};
    return proofed(res, (who, signal) =>
      proofs.suggest(
        [String(word ?? "").slice(0, 60), readLanguages([lang])[0]],
        who,
        signal,
      ),
    );
  });
}

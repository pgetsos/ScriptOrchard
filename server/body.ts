import express, { type RequestHandler } from "express";

/** Refuses a request whose body is not a JSON object. */
export const needsBody: RequestHandler = (req, res, next) => {
  if (req.body && typeof req.body === "object" && !Array.isArray(req.body))
    next();
  else res.status(400).json({ error: "Send a JSON object." });
};
/**
 * Reads a JSON object. Routes behind this can rely on `req.body`. Its fields
 * still need checking.
 */
export function json(limit: string | number): RequestHandler {
  const read = express.json({ limit });
  return (req, res, next) =>
    read(req, res, (error?: unknown) =>
      error ? next(error) : needsBody(req, res, next),
    );
}

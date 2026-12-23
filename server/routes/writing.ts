// The writing days, sprints and rest days of whoever is signed in. No request
// can name somebody else.
import type { Express } from "express";
import { z } from "zod";
import { isDay, sprintMinutes } from "../../shared/writingDays.ts";
import type { Services } from "../app.ts";
import { json } from "../body.ts";
import { projectSummary } from "../projects.ts";

const hour = 3600_000;
const restSchema = z.object({
  weekdays: z.array(z.number().int().min(0).max(6)).max(7),
  days: z.array(z.string().refine(isDay)).max(2000),
});
const sprintSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
  start: z.number().int().min(0),
  // One that is ended early is shorter than the shortest that can be started.
  minutes: z.number().int().min(1).max(sprintMinutes.most),
  words: z.number().int().min(-1e6).max(1e6),
});

export function writingRoutes(
  app: Express,
  { access, store, writing }: Services,
) {
  app.get("/api/writing", (_req, res) => {
    const { user } = res.locals;
    const open = store
      .books()
      .filter((b) => access.role(user, b.id) !== "none");
    res.json({
      days: writing.days(user.name),
      sprints: writing.sprints(user.name),
      rest: writing.rest(user.name),
      projects: open.map(({ id }) => ({
        id,
        title: projectSummary(store, id).title,
      })),
    });
  });
  app.put("/api/writing/rest", json("64kb"), (req, res) => {
    const rest = restSchema.safeParse(req.body);
    if (!rest.success)
      return res.status(400).json({ error: "Choose weekdays and dates." });
    const { weekdays, days } = rest.data;
    writing.setRest(res.locals.user.name, {
      weekdays: [...new Set(weekdays)].sort(),
      days: [...new Set(days)].sort(),
    });
    res.json({ ok: true });
  });
  app.post("/api/writing/sprints", json("64kb"), (req, res) => {
    const list = z.array(sprintSchema).max(200).safeParse(req.body.sprints);
    // A clock can be wrong, but a sprint that ends next year would stay on top.
    if (
      !list.success ||
      list.data.some((x) => x.start > Date.now() + 26 * hour)
    )
      return res.status(400).json({ error: "This sprint can’t be saved." });
    writing.addSprints(res.locals.user.name, list.data);
    res.json({ ok: true });
  });
  app.delete("/api/writing", json("1kb"), (req, res) => {
    if (req.body.everything !== true)
      return res.status(400).json({ error: "Confirm what is deleted." });
    writing.forget(res.locals.user.name);
    res.json({ ok: true });
  });
}

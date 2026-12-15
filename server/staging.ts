import { z } from "zod";
import { directions } from "./screenplay.ts";
import { id, type Line } from "./model.ts";

// The browser policy disallows dynamic code compilation, including detection probes.
if (typeof window !== "undefined") z.config({ jitless: true });
export const performanceCues = directions.filter(
  (k) => k !== "Dialogue" && k !== "Event",
);
const plan = z.strictObject({
  emotion: z.string().trim().max(80),
  cues: z
    .array(
      z.strictObject({
        kind: z.enum(performanceCues),
        value: z.string().trim().min(1).max(240),
        at: z.number().min(0).max(599),
      }),
    )
    .min(1)
    .max(12),
});
export function stagingInput(l: Line) {
  return JSON.stringify([
    l.id,
    l.scene,
    l.speaker,
    l.text,
    l.emotion,
    l.direction,
    l.sequence,
  ]);
}
export function proposal(raw: string, line: Line) {
  try {
    const result = plan.parse(JSON.parse(raw));
    for (const cue of result.cues)
      if (
        cue.kind === "Pause" &&
        !(Number(cue.value) > 0 && cue.at + Number(cue.value) <= 600)
      )
        throw Error();
    return { ...result, base: stagingInput(line) };
  } catch {
    throw Error(
      "Use JSON with an emotion and 1–12 valid cues. Start times must be 0–599 seconds and pauses must finish by 600.",
    );
  }
}
export function applyPlan(
  line: Line | undefined,
  draft: ReturnType<typeof proposal>,
) {
  if (!line || stagingInput(line) !== draft.base)
    throw Error(
      "The line or its direction changed. Request a fresh suggestion.",
    );
  return {
    emotion: line.emotion?.trim() ? line.emotion : draft.emotion,
    sequence: [
      ...(line.sequence || []),
      ...draft.cues.map((c) => ({ ...c, id: id() })),
    ].sort((a, b) => a.at - b.at),
  };
}

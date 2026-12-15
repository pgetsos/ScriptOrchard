import { readFileSync } from "node:fs";
import { gameSchema, schema } from "./server/schema.ts";
import { narrativeReport } from "./server/narrative.ts";
try {
  if (!process.argv[2]) throw Error("Supply a path to Game JSON or a project.");
  const data = JSON.parse(readFileSync(process.argv[2], "utf8"));
  const project = data.game ? schema.parse(data) : undefined;
  if (!project && data.version !== 1)
    throw Error("Expected Game JSON version 1.");
  const result = narrativeReport(
    project?.game || gameSchema.parse(data),
    project,
  );
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.passed ? 0 : 1;
} catch (error) {
  console.error(JSON.stringify({ error: error.message }));
  process.exitCode = 2;
}

import policy from "../packaging/standalone/policy.json";
import { fromFountain } from "../shared/fountain";
import type { Project } from "../shared/model";
import { isNewer, leftOut, newerFile } from "../shared/newer";
import { fileTokens } from "./Desktop";
import { locked, unlock } from "./portable";
import { api } from "./store";

export type Opened = {
  project: Project;
  /** Parts of the file that this version would drop. */
  lost: string[];
  /** A portable project, as the server takes it. */
  archive?: { format: string; project: Project; media: unknown[] };
  /** Desktop can keep a portable file up to date. */
  token?: string;
};

/** Reads a chosen file, or returns nothing if it needs its passphrase first. */
export async function openFile(
  file: File,
  phrase?: string,
): Promise<Opened | undefined> {
  if (/\.scriptorchard$/i.test(file.name)) return openPortable(file, phrase);
  if (/\.fountain$/i.test(file.name))
    return { project: fromFountain(await file.text()), lost: [] };
  const project = await api<Project>("preview", "POST", file);
  const text = await file.text();
  // Archives start with "PK".
  const lost = text.startsWith("P") ? [] : leftOut(JSON.parse(text), project);
  return { project, lost };
}
async function openPortable(
  file: File,
  phrase?: string,
): Promise<Opened | undefined> {
  if (file.size > policy.portableLimit)
    throw Error("Choose a portable project up to 128 MiB.");
  const data = await file.arrayBuffer();
  const secure = locked(new Uint8Array(data));
  if (secure && phrase === undefined) return;
  const text = new TextDecoder().decode(
    secure ? await unlock(data, phrase!) : data,
  );
  let input;
  try {
    input = JSON.parse(text);
  } catch {
    throw Error("Unsupported portable file.");
  }
  if (isNewer(input)) throw Error(newerFile);
  if (input?.format !== "ScriptOrchard/1" || !Array.isArray(input.media))
    throw Error("Unsupported portable file.");
  const { schema } = await import("../shared/schema");
  const checked = schema.safeParse(input.project);
  if (!checked.success) throw Error("Invalid project data.");
  const { format, project, media } = input;
  return {
    project,
    lost: leftOut(project, checked.data),
    archive: { format, project, media },
    token: fileTokens.get(file),
  };
}

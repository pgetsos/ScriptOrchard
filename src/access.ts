import type { Ability } from "../server/access";

export type Person = {
  name: string;
  /** "owner", "editor" or "viewer". `access` has the role in this project. */
  role: string;
  access?: string;
  may?: readonly string[];
};
/** What the three old roles can do, for copies saved by an earlier version. */
const usual: Record<string, readonly string[]> = {
  owner: [
    "read",
    "comment",
    "desk",
    "write",
    "program",
    "lead",
    "people",
    "manage",
  ],
  editor: ["read", "comment", "desk", "write", "program"],
};
/**
 * Whether somebody has an ability in the open project. The server decides, see
 * server/access.ts. This only keeps buttons away that it would refuse.
 */
export const may = (s: { user: Person }, ability: Ability) =>
  (s.user.may ?? usual[s.user.role] ?? ["read"]).includes(ability);

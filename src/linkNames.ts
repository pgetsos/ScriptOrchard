import type { Project } from "../shared/model";
import { t } from "./i18n";

// Relationships as the page says them. The kinds are saved in English.

// i18n
const phrases: Record<string, string> = {
  Relationship: "is related to",
  Parent: "is a parent of",
  Partner: "is the partner of",
  Sibling: "is a sibling of",
  Guardian: "is the guardian of",
  Member: "is a member of",
  Leader: "leads",
  Alliance: "is allied with",
  Rivalry: "is a rival of",
  Treaty: "has a treaty with",
  Debt: "owes a debt to",
  Betrayal: "betrayed",
  "Part of": "is part of",
};
/** What stands between the names of two entries: "is a parent of" */
export const phrase = (kind: string) =>
  Object.hasOwn(phrases, kind)
    ? t(phrases[kind])
    : t("is linked to ({kind})", { kind });

/** The title of an entry. A writer's own words are never translated. */
export const title = (p: Project, key: string) =>
  p.entries.find((e) => e.id === key)?.title || t("Missing entry");

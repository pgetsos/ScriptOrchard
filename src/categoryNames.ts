import { defaultCategories } from "../shared/categories";
import { t } from "./i18n";

/**
 * A category as people see it. A project starts with a few that are saved in
 * English. All others are the writer's own words, which stay as they are.
 */
export const categoryName = (title: string) =>
  defaultCategories.includes(title) ? t(title) : title;

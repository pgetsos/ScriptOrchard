import { itemNames, shortTitle, type MediaItem } from "../shared/mediaItems.ts";
import { list } from "./dates.ts";
import { t } from "./i18n.ts";

/** For example: the portrait of “Ada”, the map “North”, and 3 more */
export function itemsText(items: MediaItem[], count = items.length) {
  const shown = items
    .slice(0, 5)
    .map(({ kind, title }) =>
      t(itemNames[kind], { name: shortTitle(title) || t("Untitled") }),
    );
  const rest = count - shown.length;
  return list(rest > 0 ? [...shown, t("{n} more", { n: rest })] : shown);
}

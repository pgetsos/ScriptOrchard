import { useSyncExternalStore } from "react";
import type { Studio } from "./store";
import { channel } from "./channel";

// Between a phone and a wide window there is no room for the names of the
// pages, the outline and the text. The names give way first, until the person
// says otherwise. Each width remembers its own choice.
const key = "sidebar-collapsed-medium";
// Private windows may refuse storage: the choice then lasts until the page closes.
const store = <T>(access: () => T) => {
  try {
    return access();
  } catch {
    return undefined;
  }
};
const medium = channel(store(() => localStorage.getItem(key)) !== "false");
const between = matchMedia("(min-width: 940.02px) and (max-width: 1200px)");
const listen = (changed: () => void) => {
  between.addEventListener("change", changed);
  return () => between.removeEventListener("change", changed);
};

/** Whether the navigation shows icons only, and how to change that. */
export function useNavigation(s: Studio) {
  const narrow = useSyncExternalStore(listen, () => between.matches);
  const own = useSyncExternalStore(medium.subscribe, medium.get);
  return {
    iconsOnly: narrow ? own : s.sidebarCollapsed,
    showIconsOnly(value: boolean) {
      if (!narrow) return s.collapseSidebar(value);
      medium.set(value);
      store(() => localStorage.setItem(key, String(value)));
    },
    reset() {
      s.collapseSidebar(false);
      medium.set(true);
      store(() => localStorage.removeItem(key));
    },
  };
}

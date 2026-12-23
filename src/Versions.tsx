import { t } from "./i18n";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

/** Steps through the answers to one request. */
export function Versions({
  count,
  at,
  busy,
  choose,
}: {
  count: number;
  at: number;
  busy?: boolean;
  choose: (at: number) => void;
}) {
  if (count < 2) return null;
  // The buttons stay reachable at either end, so the keyboard keeps its place.
  const step = (by: number, name: string, icon: ReactNode) => {
    const off = busy || at + by < 0 || at + by >= count;
    return (
      <button
        type="button"
        className="icon"
        title={name}
        aria-label={name}
        aria-disabled={off}
        onClick={() => off || choose(at + by)}
      >
        {icon}
      </button>
    );
  };
  return (
    <span className="reply-versions" role="group" aria-label={t("Answers")}>
      {step(-1, t("Earlier answer"), <ChevronLeft />)}
      <output>{t("{n} of {total}", { n: at + 1, total: count })}</output>
      {step(1, t("Later answer"), <ChevronRight />)}
    </span>
  );
}

import type { Studio } from "./store";
import { useWorkshop } from "./useWorkshop";
import { WorkshopQueue } from "./WorkshopQueue";
import { WorkshopTeam } from "./WorkshopTeam";
import { t } from "./i18n";

/** Longer jobs for the AI team, and their results. See also AutoTeam.tsx. */
export function Workshop({ s }: { s: Studio }) {
  if (s.user.role !== "owner")
    return (
      <p>{t("The background worker is available to the workspace owner.")}</p>
    );
  return <Desk s={s} />;
}
function Desk({ s }: { s: Studio }) {
  const w = useWorkshop(s);
  return (
    <div className="game scroll">
      <div className="twins">
        <WorkshopTeam s={s} w={w} />
        <WorkshopQueue s={s} w={w} />
      </div>
    </div>
  );
}

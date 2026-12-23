import { onDemand, whenIdle } from "./onDemand";

// Everything that isn't needed to show the frame of the workspace.
export const Writing = onDemand(() =>
  import("./Writing").then((m) => m.Writing),
);
export const Codex = onDemand(() => import("./Codex").then((m) => m.CodexPage));
export const Library = onDemand(() =>
  import("./Library").then((m) => m.Library),
);
export const Board = onDemand(() => import("./Planning").then((m) => m.Board));
export const Desk = onDemand(() => import("./Planning").then((m) => m.Desk));
export const Compare = onDemand(() =>
  import("./Planning").then((m) => m.Compare),
);
export const ProjectsPage = onDemand(() =>
  import("./Planning").then((m) => m.ProjectsPage),
);
export const World = onDemand(() => import("./World").then((m) => m.World));
export const GameStudio = onDemand(() =>
  import("./Game").then((m) => m.GameStudio),
);
export const Workshop = onDemand(() =>
  import("./Workshop").then((m) => m.Workshop),
);
export const SettingsPage = onDemand(() =>
  import("./Settings").then((m) => m.SettingsPage),
);
export const Assistant = onDemand(() =>
  import("./Assistant").then((m) => m.Assistant),
);
export const Composer = onDemand(() =>
  import("./Composer").then((m) => m.Composer),
);
export const Palette = onDemand(() =>
  import("./Palette").then((m) => m.Palette),
);
export const Dialogs = onDemand(() =>
  import("./Dialogs").then((m) => m.Dialogs),
);
export const Recovery = onDemand(() =>
  import("./Recovery").then((m) => m.Recovery),
);

/** Gets the rest in the order it is most likely needed. */
export function loadAhead(writes: boolean, games: boolean) {
  const { connection } = navigator as { connection?: { saveData?: boolean } };
  if (connection?.saveData) return;
  return whenIdle([
    Writing,
    Palette,
    ...(writes ? [Assistant, Composer] : []),
    Dialogs,
    Codex,
    Board,
    World,
    SettingsPage,
    ...(games ? [GameStudio] : []),
    ...(writes ? [Library, Workshop] : []),
  ]);
}

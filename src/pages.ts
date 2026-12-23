import { sentToReaders } from "../shared/reader.ts";
import type { Route } from "./route.ts";

// The pages of the workspace and who can use them.

export const worldTabs = ["Timeline", "Relationships", "Maps"];
export const boardViews = [
  "Chapters",
  "Outline",
  "Corkboard",
  "Pacing",
  "Threads",
];
export const gameTabs = [
  "Dialogue",
  "Cutscenes",
  "Scene overview",
  "Flowchart",
  "Story map",
  "State",
  "Quests",
  "Schedules",
  "Routes",
  "Play",
  "Readiness",
  "Localization",
  "Production",
  "Export",
];
export const sections = [
  "Manuscript",
  "Codex",
  "Snippets",
  "Chats",
  "Board",
  "World",
  "Game",
  "Workshop",
  "Review",
];

/**
 * The fields a page is there to show. People who only read get a part of the
 * project, and shared/reader.ts decides which. A page is offered to them when
 * at least one of its fields can reach them.
 */
export const shows: Record<string, string[]> = {
  Manuscript: ["acts"],
  Codex: ["entries"],
  "Codex/templates": ["templates"],
  "Codex/categories": ["categories"],
  Snippets: ["snippets"],
  Chats: ["chats"],
  Board: ["acts"],
  "Board/Chapters": ["acts"],
  "Board/Outline": ["acts"],
  "Board/Corkboard": ["acts"],
  "Board/Pacing": [
    "acts.chapters.scenes.tension",
    "acts.chapters.scenes.emotion",
  ],
  "Board/Threads": ["acts.chapters.scenes.threads", "promises"],
  World: ["events", "connections", "maps"],
  "World/Timeline": ["events"],
  "World/Relationships": ["connections", "entries.relations"],
  "World/Maps": ["maps"],
  Game: ["game.lines"],
  "Game/Dialogue": ["game.lines"],
  "Game/Cutscenes": ["game.lines.sequence"],
  "Game/Scene overview": ["acts", "game.lines"],
  "Game/Flowchart": ["game.lines.choices"],
  "Game/Story map": ["game.lines.choices"],
  "Game/State": ["game.variables"],
  "Game/Quests": ["game.quests"],
  "Game/Schedules": ["game.schedule"],
  "Game/Routes": ["game.lines.choices", "game.scenarios"],
  "Game/Play": ["game.lines"],
  // Without the progress of the work these would call everything unfinished.
  "Game/Readiness": [
    "game.scenarios",
    "game.lines.recording",
    "game.lines.approvals",
  ],
  "Game/Localization": ["game.lines.translations"],
  "Game/Production": ["game.lines.recording", "game.lines.takes.status"],
  "Game/Export": ["game.lines"],
  Workshop: ["assistants", "prompts", "glossary"],
  Review: ["acts"],
};

type Person = { user: { role: string } };
/** Whether a page, or a tab of it, has anything for this person. */
export const offers = (s: Person, page: string, tab?: string): boolean =>
  s.user.role !== "viewer" ||
  [page, page + "/" + tab].every(
    (name) => shows[name]?.some(sentToReaders) ?? true,
  );

/** Where an address leads instead, when its page has nothing for a person. */
export function instead(s: Person, route: Route): Route | undefined {
  if (!offers(s, route.page)) return { book: route.book, page: "Manuscript" };
  const tab = route.page === "Codex" ? route.item : route.sub;
  if (offers(s, route.page, tab)) return undefined;
  const tabs = { Board: boardViews, World: worldTabs, Game: gameTabs }[
    route.page
  ];
  return {
    book: route.book,
    page: route.page,
    sub: tabs?.find((name) => offers(s, route.page, name)),
  };
}

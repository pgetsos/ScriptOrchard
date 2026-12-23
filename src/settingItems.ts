import { settingsSections } from "./route.ts";
// Settings that search can open, by section. Labels match what the page shows.
// The page marks their place with data-setting.
// i18n: label
export const settingItems: {
  key: string;
  label: string;
  section: string;
  owner?: boolean;
}[] = [
  { key: "name", label: "Collaboration display name", section: "Account" },
  { key: "password", label: "Password and devices", section: "Account" },
  { key: "passkeys", label: "Passkeys", section: "Account" },
  { key: "tokens", label: "Access tokens", section: "Account" },
  { key: "two-step", label: "Two-step sign-in", section: "Account" },
  { key: "sign-out", label: "Sign out", section: "Account" },
  {
    key: "layout",
    label: "Layout, theme and shortcuts",
    section: "Appearance",
  },
  {
    key: "game-tools",
    label: "Workspace preset and game tools",
    section: "Appearance",
  },
  {
    key: "interface-language",
    label: "Interface language",
    section: "Appearance",
  },
  { key: "autosave", label: "Autosave interval", section: "Appearance" },
  { key: "text-size", label: "Text size", section: "Appearance" },
  {
    key: "links",
    label: "Highlight Codex references in scenes",
    section: "Appearance",
  },
  {
    key: "dictionary",
    label: "Proofreading languages and dictionaries",
    section: "Appearance",
  },
  { key: "install", label: "Install Script Orchard", section: "Appearance" },
  { key: "project", label: "Edit project", section: "Project" },
  { key: "language", label: "Manuscript language", section: "Project" },
  { key: "trash", label: "Trash", section: "Project" },
  { key: "offline", label: "Offline writing", section: "Project" },
  { key: "connect", label: "Connect AI", section: "AI" },
  { key: "ai-access", label: "Who can use AI", section: "AI", owner: true },
  { key: "prompts", label: "Assistant prompts", section: "AI" },
  {
    key: "accounts",
    label: "People and writer accounts",
    section: "Team",
  },
  { key: "invitations", label: "Invitations", section: "Team" },
  { key: "reader-links", label: "Reader links", section: "Team" },
  { key: "co-owners", label: "Co-owners", section: "Team", owner: true },
  {
    key: "backups",
    label: "Server backups",
    section: "Workspace",
    owner: true,
  },
  { key: "audit", label: "Audit log", section: "Workspace", owner: true },
  {
    key: "release",
    label: "Version and updates",
    section: "Server",
    owner: true,
  },
  {
    key: "storage",
    label: "Storage by project",
    section: "Server",
    owner: true,
  },
  { key: "media", label: "Media library", section: "Server", owner: true },
  {
    key: "offsite",
    label: "Off-site backups",
    section: "Server",
    owner: true,
  },
  { key: "webhooks", label: "Webhooks", section: "Server", owner: true },
  {
    key: "devices",
    label: "Signed-in devices",
    section: "Server",
    owner: true,
  },
  {
    key: "access",
    label: "Ways into the workspace",
    section: "Server",
    owner: true,
  },
];

export function settingsNavigation(
  owner: boolean,
  desktop: boolean,
  {
    viewer = false,
    people = owner,
  }: {
    /** Whether this person only reads. */
    viewer?: boolean;
    /** Whether this person looks after the people of the open project. */
    people?: boolean;
  } = {},
) {
  const sections = settingsSections.filter((x) =>
    x === "Team"
      ? people && !desktop
      : x === "Server"
        ? owner && !desktop
        : (owner || x !== "Workspace") && !(viewer && x === "AI"),
  );
  // i18n
  const label = (section: string) =>
    desktop && section === "Account" ? "Desktop" : section;
  const hidden = new Set([
    "name",
    "password",
    "passkeys",
    "tokens",
    "sign-out",
    "install",
    "offline",
    "ai-access",
  ]);
  // What the server refuses people who only read.
  const refused = new Set(["project", "language", "trash", "autosave"]);
  // i18n: label
  const items = settingItems
    .filter(
      (item) =>
        sections.includes(item.section) &&
        (owner || !item.owner) &&
        !(desktop && hidden.has(item.key)) &&
        !(viewer && refused.has(item.key)),
    )
    .map((item) =>
      desktop && item.key === "backups"
        ? { ...item, label: "Back up and restore" }
        : item,
    );
  // i18n: label
  if (desktop)
    items.push(
      { key: "recovery", label: "Recovery drafts", section: "Account" },
      { key: "desktop", label: "Desktop startup", section: "Account" },
      {
        key: "desktop-backups",
        label: "Automatic backups",
        section: "Workspace",
      },
    );
  return { sections, label, items };
}

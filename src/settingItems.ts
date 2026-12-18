// Settings that search can open, by section. Labels match what the page shows.
export const settingItems: {
  key: string;
  label: string;
  section: string;
  owner?: boolean;
}[] = [
  { key: "name", label: "Collaboration display name", section: "Account" },
  { key: "password", label: "Password and devices", section: "Account" },
  { key: "two-step", label: "Two-step sign-in", section: "Account" },
  { key: "sign-out", label: "Sign out", section: "Account" },
  {
    key: "layout",
    label: "Layout, theme and shortcuts",
    section: "Appearance",
  },
  { key: "text-size", label: "Text size", section: "Appearance" },
  {
    key: "links",
    label: "Highlight Codex references in scenes",
    section: "Appearance",
  },
  { key: "install", label: "Install Script Orchard", section: "Appearance" },
  { key: "project", label: "Edit project", section: "Project" },
  { key: "trash", label: "Trash", section: "Project" },
  { key: "offline", label: "Offline writing", section: "Project" },
  { key: "connect", label: "Connect AI", section: "AI" },
  {
    key: "accounts",
    label: "Writer accounts",
    section: "Workspace",
    owner: true,
  },
  {
    key: "backups",
    label: "Server backups",
    section: "Workspace",
    owner: true,
  },
  { key: "audit", label: "Audit log", section: "Workspace", owner: true },
];

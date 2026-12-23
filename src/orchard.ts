import type policy from "../packaging/standalone/policy.json";
import type { Snapshot } from "./store";

// What the desktop app offers this page. In a browser there is no
// window.orchard.

export type Backup = { folder: string; schedule: string; keep: number };
export type BackupChange = Pick<Backup, "schedule" | "keep"> & {
  folderAction?: "choose" | "default";
};
export type Updates = {
  current: string;
  version?: string;
  installable?: boolean;
  rollback?: string;
  files: string[];
  automatic: boolean;
  signatures?: boolean;
  problem?: string;
};
export type Startup = keyof typeof policy.startup;
export type Preferences = Backup & {
  lock: boolean;
  system: boolean;
  startup: Startup;
};
export type RecoveryEntry = {
  id: string;
  missing: boolean;
  book: string;
  time: number;
  title: string;
};
export type RecentProject = { id: string; title: string; untouched?: boolean };
export type Draft = Pick<Snapshot, "rev" | "project"> & {
  id: string;
  time: number;
};
declare global {
  interface Window {
    orchard?: {
      archive(
        action: "move" | "restore" | "export",
      ): Promise<string | undefined>;
      hosted(address: string): Promise<void>;
      bind(id: string, token: string): Promise<void>;
      linked(id: string): Promise<{
        name: string;
        locked: boolean;
        original?: Uint8Array;
      } | null>;
      writeBack(id: string, bytes: Uint8Array): Promise<string | null>;
      filePhrase(): Promise<string | null>;
      location(action?: "choose" | "default"): Promise<string | null>;
      diagnostics(): Promise<boolean>;
      settings(): Promise<Preferences>;
      godot(action?: "choose" | "forget"): Promise<string | null>;
      updates(value?: "check" | boolean): Promise<Updates>;
      install(back: boolean): Promise<boolean>;
      getUpdate(name: string): Promise<boolean>;
      jobDone(): Promise<void>;
      startup(value: Startup): Promise<Preferences>;
      showBackups(): Promise<void>;
      visit(id: string, projects: RecentProject[]): Promise<string[]>;
      drafts(): Promise<Omit<RecoveryEntry, "missing">[]>;
      configure(settings: BackupChange): Promise<Preferences | null>;
      protect(): Promise<Preferences>;
      exportKey(): Promise<boolean>;
      cancelIncoming(): Promise<void>;
      importFile(
        incoming?: boolean,
      ): Promise<{ name: string; bytes: Uint8Array; token?: string } | null>;
      journal(
        book: string,
        data?: Omit<Draft, "time"> | { id: string; clear: true },
      ): Promise<Draft | undefined>;
      listen(fn: (command: string) => void): () => void;
    };
  }
}

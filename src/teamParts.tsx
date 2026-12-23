import { useEffect, useRef, useState } from "react";
import type { GivenRole } from "../server/access";
import { t } from "./i18n";

// What the parts of the Team page share.

/** A project whose people this person looks after. */
export type Managed = { id: string; title: string; role: string };
export const roles: GivenRole[] = ["viewer", "commenter", "editor", "co-owner"];
const roleNames = (): Record<string, string> => ({
  viewer: t("Viewer"),
  commenter: t("Commenter"),
  editor: t("Editor", {}, "role"),
  "co-owner": t("Co-owner"),
});
/** What a role is called, or that somebody has none. */
export const roleName = (role: string) => roleNames()[role] ?? t("No access");
export const titleOf = (project: { title: string }) =>
  project.title.trim() || t("Untitled project");

/** The button that opens a form. Focus returns to it once its work is done. */
export function useOpener() {
  const opener = useRef<HTMLButtonElement>(null);
  return {
    opener,
    // The button may only come back with the next picture.
    back: () => void setTimeout(() => opener.current?.focus()),
  };
}
/** A form that starts at its first field. */
export function useFirstField() {
  const form = useRef<HTMLFormElement>(null);
  useEffect(
    () => form.current?.querySelector<HTMLElement>("input,select")?.focus(),
    [],
  );
  return form;
}

/** A picker for the role of one person in one project. */
export function RolePicker({
  label,
  value,
  change,
  owner,
  none,
}: {
  label: string;
  value: string;
  change: (role: string) => void;
  /** Only the owner appoints co-owners. */
  owner: boolean;
  /** The words for no role at all, where that can be chosen. */
  none?: string;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => change(e.target.value)}
    >
      {none && <option value="none">{none}</option>}
      {roles
        .filter((role) => owner || role !== "co-owner")
        .map((role) => (
          <option key={role} value={role}>
            {roleName(role)}
          </option>
        ))}
    </select>
  );
}

/** A new link. The server can't show it a second time. */
export function NewLink({
  url,
  about,
  done,
}: {
  url: string;
  about: string;
  done: () => void;
}) {
  const [copied, tell] = useState("");
  return (
    <div className="team-link" role="group" aria-label={t("New link")}>
      <p role="status">{about}</p>
      <div className="flow">
        <input
          readOnly
          aria-label={t("Link")}
          value={url}
          autoFocus
          onFocus={(e) => e.target.select()}
        />
        <button
          type="button"
          className="primary"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
              tell(t("Copied."));
            } catch {
              // Not every address may use the clipboard.
              tell(t("Select the link and copy it."));
            }
          }}
        >
          {t("Copy link")}
        </button>
        <button type="button" onClick={done}>
          {t("Done")}
        </button>
      </div>
      <small>
        {t(
          "This link is shown only once. Send it to one person, and not in public.",
        )}
      </small>
      {copied && <small role="status">{copied}</small>}
    </div>
  );
}
export { longDay as day } from "./dates";

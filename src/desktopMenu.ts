import { useEffect, useEffectEvent } from "react";
import policy from "../packaging/standalone/policy.json";
import { saveAndLeave } from "./leaving";
import type { RecentProject } from "./orchard";
import { projectAddress } from "./route";
import { api, book, download, recentBooks, type Studio } from "./store";
import { t } from "./i18n";
import { notify } from "./ui";

// The menus, linked files and dropped files of the desktop app.

export const fileTokens = new WeakMap<File, string>();
async function writeLinked(s: Studio) {
  const desktop = window.orchard!;
  if (s.modalDirty.current || s.entryDirty.current)
    throw Error("Finish your current edit first.");
  await s.save();
  const source = await desktop.linked(book);
  if (!source)
    throw Error("Use File → Import and choose Open linked file first.");
  const { seal, unlock } = await import("./portable");
  let pass = "";
  if (source.locked) {
    pass = (await desktop.filePhrase()) || "";
    if (!pass) return;
    await unlock(new Uint8Array(source.original!).buffer, pass);
  }
  const data = new TextEncoder().encode(JSON.stringify(await api("portable")));
  const result = await desktop.writeBack(
    book,
    source.locked
      ? new Uint8Array(await (await seal(data.buffer, pass)).arrayBuffer())
      : data,
  );
  if (result)
    notify(
      t("Saved {name}. Previous version kept beside it.", {
        name: source.name,
      }),
    );
}
export async function desktopFile(incoming = false) {
  const file = await window.orchard!.importFile(incoming);
  if (file) {
    const result = new File([new Uint8Array(file.bytes)], file.name);
    if (file.token) fileTokens.set(result, file.token);
    return result;
  }
}
let pending: File | undefined;
export function takeImport() {
  const file = pending;
  pending = undefined;
  return file;
}
export async function openBook(s: Studio, id: string) {
  if (s.entryDirty.current || s.modalDirty.current)
    throw Error("Finish your current edit before switching projects.");
  const projects = await api<RecentProject[]>("projects");
  if (!projects.some((p) => p.id === id))
    throw Error("This project is no longer available.");
  await saveAndLeave(s);
  location.assign(projectAddress(id));
}
export async function backupNow(s: Studio) {
  const rev = await s.save();
  await api("copies", "POST", { rev });
}
function importProject(s: Studio, file: File) {
  if (
    file.size >
      (file.name.toLowerCase().endsWith(".scriptorchard")
        ? policy.portableLimit
        : policy.importLimit) ||
    !policy.extensions.some((ext) =>
      file.name.toLowerCase().endsWith("." + ext),
    )
  )
    return notify(
      t(
        "Choose a supported file up to 32 MiB or a portable project up to 128 MiB.",
      ),
      { tone: "error" },
    );
  pending = file;
  s.open("Export");
}
export async function openDesktopFile(s: Studio) {
  const file = await desktopFile();
  if (file) importProject(s, file);
}
export function useDesktopMenu(s: Studio) {
  const handleStartupFile = useEffectEvent((file: File) =>
    importProject(s, file),
  );
  useEffect(() => {
    const desktop = window.orchard;
    const key = "visited:" + s.user.name;
    const recent = recentBooks(s.user.name);
    localStorage.setItem(
      key,
      JSON.stringify([book, ...recent.filter((id) => id !== book)].slice(0, 8)),
    );
    if (!desktop) return;
    void desktopFile(true)
      .then((file) => {
        if (file) handleStartupFile(file);
      })
      .catch((e) => notify(t(e), { tone: "error" }));
    void api<RecentProject[]>("projects")
      .then((projects) => desktop.visit(book, projects))
      .catch(() =>
        notify(t("Could not update recent projects."), { tone: "error" }),
      );
  }, [s.user.name]);
  useEffect(() => {
    if (!window.orchard) return;
    function drag(event: DragEvent) {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      if (event.type !== "drop" || document.querySelector("dialog[open]"))
        return;
      const files = event.dataTransfer.files;
      if (files.length === 1) importProject(s, files[0]);
    }
    window.addEventListener("dragover", drag);
    window.addEventListener("drop", drag);
    return () => {
      window.removeEventListener("dragover", drag);
      window.removeEventListener("drop", drag);
    };
  }, [s]);
  useEffect(
    () =>
      window.orchard?.listen(async (command) => {
        try {
          if (command === "available")
            return notify(t("A desktop update is available in Settings."));
          if (command === "save") return s.saveNow();
          // From the menu of a misspelled word. Words hold no colons.
          const [kind, where, word] = command.split(":");
          if (kind === "dictionary")
            return await s.addWord(
              word,
              where === "project" && s.user.role !== "viewer"
                ? "project"
                : "general",
            );
          if (
            command === "incoming" &&
            document.querySelector("dialog[open]")
          ) {
            await window.orchard?.cancelIncoming();
            return notify(
              t("Close the current dialog and open the file again."),
            );
          }
          if (document.querySelector("dialog[open]"))
            return notify(t("Close the current dialog first."));
          if (command === "writeBack") await writeLinked(s);
          if (command === "refreshRecent")
            await window.orchard!.visit(book, await api("projects"));
          if (command.startsWith("open:")) await openBook(s, command.slice(5));
          if (command === "showBackups") await window.orchard!.showBackups();
          if (command === "backupNow") {
            await backupNow(s);
            notify(t("Workspace backup created."));
          }
          if (command === "recovery") {
            s.open("Settings", "Account");
            s.setView("Settings:focus", "recovery");
          }
          if (/^export:(word|pdf|epub|manuscript)$/.test(command)) {
            await s.save();
            location.assign(
              "/api/" + command.slice(7) + "?book=" + encodeURIComponent(book),
            );
          }
          if (command === "copy") {
            await s.save();
            await download(s.latest.current);
          }
          if (command === "settings") s.open("Settings", "Account");
          if (command === "projects") s.open("Projects");
          if (command === "hosted") s.open("Hosted workspace");
          if (command === "history") s.open("History");
          if (command === "backups") s.open("Settings", "Workspace");
          if (command === "export") s.open("Export");
          if (command === "import" || command === "incoming") {
            const file = await desktopFile(command === "incoming");
            if (file) importProject(s, file);
          }
        } catch (e: any) {
          notify(t(e), { tone: "error" });
        }
      }),
    [s],
  );
}

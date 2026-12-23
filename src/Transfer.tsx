import { lazy, Suspense, useEffect, useEffectEvent, useState } from "react";
import { takeImport } from "./desktopMenu";
import { ExportManuscript, SaveProject, useChoices } from "./Export";
import { ImportFile, ImportPreview, UnlockFile } from "./Import";
import { openFile, type Opened } from "./importing";
import type { Studio } from "./store";
import { useTask } from "./useTask";
import { t } from "./i18n";

const ExportBuilder = lazy(() =>
  import("./ExportBuilder").then((m) => ({ default: m.ExportBuilder })),
);

/** Takes a project out of the workspace, or brings one in. */
export function Transfer({ s }: { s: Studio }) {
  const [opened, open] = useState<Opened>(),
    // An encrypted file that waits for its passphrase.
    [sealed, hold] = useState<File>(),
    [again, comeBack] = useState(false),
    // The page with all options: not opened yet, open, or closed again.
    [builder, show] = useState<"open" | "closed">();
  const choices = useChoices(s);
  const { busy, error, run } = useTask();
  const choose = (pick: () => Promise<File | undefined>) =>
    run(async () => {
      const file = await pick();
      if (!file) return;
      const content = await openFile(file).catch((e) => {
        comeBack(true);
        throw e;
      });
      if (content) open(content);
      else hold(file);
    });
  // Desktop opens this dialogue with a file that was dropped or opened.
  const load = useEffectEvent(() => {
    const file = takeImport();
    if (file) void choose(async () => file);
  });
  useEffect(() => load(), []);
  if (opened)
    return (
      <ImportPreview
        s={s}
        file={opened}
        change={open}
        back={() => {
          open(undefined);
          comeBack(true);
        }}
      />
    );
  if (sealed)
    return (
      <UnlockFile
        file={sealed}
        cancel={() => {
          hold(undefined);
          comeBack(true);
        }}
        opened={(content) => {
          hold(undefined);
          open(content);
        }}
      />
    );
  if (builder === "open")
    return (
      <Suspense fallback={<p role="status">{t("Opening the options…")}</p>}>
        <ExportBuilder s={s} choices={choices} back={() => show("closed")} />
      </Suspense>
    );
  return (
    <div className="stack transfer">
      <ExportManuscript
        s={s}
        choices={choices}
        more={() => show("open")}
        returned={builder === "closed"}
      />
      {/* Readers get the manuscript. The rest is for people who write. */}
      {s.user.role !== "viewer" && (
        <>
          <SaveProject s={s} />
          <ImportFile busy={busy} error={error} again={again} choose={choose} />
        </>
      )}
    </div>
  );
}

import { X } from "lucide-react";
import { lazy, Suspense, useEffect, useRef } from "react";
import { AddToOutline } from "./AddToOutline";
import { Connections, HostedWorkspace } from "./Connections";
import { decisions } from "./Conflict";
import { Decisions } from "./Decisions";
import { Drafts } from "./Drafts";
import { EditItem } from "./EditItem";
import { History } from "./History";
import { Dictionaries } from "./Dictionaries";
import { Reader } from "./Reader";
import type { Studio } from "./store";
import { Transfer } from "./Transfer";
import { leaveDraft, Toasts } from "./ui";
import { t } from "./i18n";

const Shared = lazy(() =>
  import("./Shared").then((m) => ({ default: m.Shared })),
);

const Statistics = lazy(() =>
  import("./Statistics").then((m) => ({ default: m.Statistics })),
);
const CommentList = lazy(() =>
  import("./CommentList").then((m) => ({ default: m.CommentList })),
);

export function Dialogs({ s }: { s: Studio }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { modal, show } = s;
  const dirty = s.modalDirty;
  const close = () => show("");
  // Edits save as you type; only an unsaved new draft needs a check.
  const requestClose = () => leaveDraft(dirty, close);
  useEffect(() => {
    const dialog = ref.current;
    const trigger = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      data-workspace-dialog=""
      ref={ref}
      aria-label={t(modal)}
      onCancel={(e) => {
        e.preventDefault();
        void requestClose();
      }}
      // Browsers may force-close after repeated Escape presses; keep state in step.
      onClose={() => {
        if (ref.current?.isConnected && !ref.current.open) close();
      }}
      className={
        modal === "Co-write" ||
        modal === decisions ||
        modal === "Full manuscript" ||
        modal === "Writing statistics" ||
        (modal === "Codex entry" && !!s.target)
          ? "wide"
          : ""
      }
    >
      <div className="bar">
        <h2>{modal === "Export" ? t("Export and import") : t(modal)}</h2>
        <button title={t("Close")} onClick={() => void requestClose()}>
          <X />
        </button>
      </div>
      {modal === "Connect AI" ? (
        <Connections />
      ) : modal === "Hosted workspace" ? (
        <HostedWorkspace close={close} />
      ) : modal === "Co-write" ? (
        <Suspense fallback={<p role="status">{t("Joining shared draft…")}</p>}>
          <Shared s={s} />
        </Suspense>
      ) : modal === "Writing statistics" ? (
        <Suspense fallback={<p role="status">{t("Loading statistics…")}</p>}>
          <Statistics s={s} />
        </Suspense>
      ) : modal === "Comments" ? (
        <Suspense fallback={<p role="status">{t("Opening comments…")}</p>}>
          <CommentList s={s} />
        </Suspense>
      ) : modal === "Drafts" ? (
        <Drafts s={s} />
      ) : modal === decisions ? (
        <Decisions s={s} />
      ) : modal === "Languages and dictionaries" ? (
        <Dictionaries s={s} />
      ) : modal === "Add to outline" ? (
        <AddToOutline s={s} />
      ) : modal === "Full manuscript" ? (
        <Reader s={s} close={close} />
      ) : modal === "History" ? (
        <History s={s} />
      ) : modal === "Export" ? (
        <Transfer s={s} />
      ) : (
        <EditItem s={s} dirty={dirty} close={close} />
      )}
      <Toasts />
    </dialog>
  );
}

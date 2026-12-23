import { t } from "./i18n";
import { ClipboardCopy, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

/** A prompt to copy into another app, and a place for the reply. */
export function ManualPrompt({
  prompt,
  close,
  save,
}: {
  prompt: string;
  close: () => void;
  save: (reply: string, provider: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    box = useRef<HTMLTextAreaElement>(null);
  const [status, setStatus] = useState("");
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog ref={dialog} aria-label={t("External prompt")} onClose={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          const fields = new FormData(e.currentTarget);
          const reply = String(fields.get("reply")).trim();
          if (!reply) return;
          save(reply, String(fields.get("provider")));
          dialog.current?.close();
        }}
      >
        <div className="bar">
          <h2>{t("Review prompt")}</h2>
          <button
            type="button"
            aria-label={t("Close preview")}
            onClick={() => dialog.current?.close()}
          >
            <X />
          </button>
        </div>
        <small>
          {t(
            "Review the script, references and recent conversation below. Copy only what you want to share, then paste it in your signed-in app. Nothing is sent automatically.",
          )}
        </small>
        <textarea
          ref={box}
          aria-label={t("Prepared prompt")}
          defaultValue={prompt}
          rows={7}
        />
        <button
          type="button"
          onClick={async () => {
            const text = box.current!;
            try {
              await navigator.clipboard.writeText(text.value);
              setStatus(t("Copied"));
            } catch {
              text.focus();
              text.select();
              setStatus(t("Press Ctrl+C or ⌘C to copy the selection."));
            }
          }}
        >
          <ClipboardCopy />
          {t("Copy prompt")}
        </button>
        {status && <small role="status">{status}</small>}
        <label>
          {t("Reply from")}
          <select name="provider">
            {["Codex", "Claude"].map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("Paste reply")}
          <textarea name="reply" rows={4} required />
        </label>
        <button className="primary">{t("Save reply to chat")}</button>
      </form>
    </dialog>
  );
}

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
    <dialog ref={dialog} aria-label="External prompt" onClose={close}>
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
          <h2>Review prompt</h2>
          <button
            type="button"
            aria-label="Close preview"
            onClick={() => dialog.current?.close()}
          >
            <X />
          </button>
        </div>
        <small>
          Review the script, references and recent conversation below. Copy only
          what you want to share, then paste it in your signed-in app. Nothing
          is sent automatically.
        </small>
        <textarea
          ref={box}
          aria-label="Prepared prompt"
          defaultValue={prompt}
          rows={7}
        />
        <button
          type="button"
          onClick={async () => {
            const text = box.current!;
            try {
              await navigator.clipboard.writeText(text.value);
              setStatus("Copied");
            } catch {
              text.focus();
              text.select();
              setStatus("Press Ctrl+C or ⌘C to copy the selection.");
            }
          }}
        >
          <ClipboardCopy />
          Copy prompt
        </button>
        {status && <small role="status">{status}</small>}
        <label>
          Reply from
          <select name="provider">
            <option>Codex</option>
            <option>Claude</option>
          </select>
        </label>
        <label>
          Paste reply
          <textarea name="reply" rows={4} required />
        </label>
        <button className="primary">Save reply to chat</button>
      </form>
    </dialog>
  );
}

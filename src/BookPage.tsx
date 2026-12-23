import { useState, useSyncExternalStore } from "react";
import { Book } from "./Book";
import { enter, status } from "./visit";
import { AskHost, Toasts } from "./ui";
import { t } from "./i18n";

/** The page for people who came to read. */
export function BookPage() {
  const now = useSyncExternalStore(status.subscribe, status.get);
  return (
    <>
      {now.state === "open" ? (
        <Book now={now} />
      ) : now.state === "door" ? (
        <Door needs={now.needs} />
      ) : now.state === "closed" ? (
        <main className="book-card" role="alert">
          <h1>{t(now.title)}</h1>
          <p>{t(now.message)}</p>
          {now.signIn && <a href="/">{t("Go to sign in")}</a>}
        </main>
      ) : (
        <p role="status" className="book-card">
          {t("Opening…")}
        </p>
      )}
      <Toasts />
      <AskHost />
    </>
  );
}

/** Asks who is reading, and for the passcode of the link. */
function Door({ needs }: { needs: { name: boolean; passcode: boolean } }) {
  const [error, fail] = useState(""),
    [busy, wait] = useState(false);
  return (
    <main className="book-card">
      <h1>{t("Somebody shared a text with you")}</h1>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          const form = new FormData(e.currentTarget);
          const text = (name: string) => String(form.get(name) ?? "").trim();
          wait(true);
          fail("");
          try {
            await enter({ name: text("name"), passcode: text("passcode") });
            // Still here: the server could not use the name.
            fail(t("Use at least one letter or digit in your name."));
          } catch (e: any) {
            fail(
              e instanceof TypeError
                ? t(
                    "Couldn’t reach the server. Check your connection and try again.",
                  )
                : t(e),
            );
          }
          wait(false);
        }}
      >
        {needs.name && (
          <label>
            {t("Your name")}
            <input
              name="name"
              autoComplete="name"
              maxLength={40}
              required
              autoFocus
            />
            <small>{t("The writers see it beside your comments.")}</small>
          </label>
        )}
        {needs.passcode && (
          <label>
            {t("Passcode")}
            <input
              name="passcode"
              type="password"
              autoComplete="off"
              maxLength={64}
              required
              autoFocus={!needs.name}
            />
            <small>{t("The person who sent you the link knows it.")}</small>
          </label>
        )}
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy}>
          {busy ? t("Opening…") : t("Start reading")}
        </button>
      </form>
    </main>
  );
}

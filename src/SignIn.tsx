import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  BookOpen,
  Eye,
  EyeOff,
  GitFork,
  LibraryBig,
  MessagesSquare,
} from "lucide-react";
import { unlock } from "./offline";
import { api, type Snapshot } from "./store";
import { onEscape } from "./ui";
import { T, t } from "./i18n";

const PasskeySignIn = lazy(() => import("./PasskeySignIn"));

export function Brand() {
  return (
    <strong className="brand">
      <img src="/writer.svg" alt="" />
      Script Orchard
    </strong>
  );
}
/** Shown when a session ends. Open dialogs stay as they were, underneath. */
export function SignInAgain({
  name,
  done,
}: {
  name: string;
  done: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    const trigger = document.activeElement;
    dialog?.showModal();
    dialog?.querySelector<HTMLInputElement>("[name=password]")?.focus();
    return () => {
      if (dialog?.open) dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="sign-in-again"
      aria-label={t("Sign in again")}
      onKeyDown={onEscape(() => {})}
      onCancel={(e) => e.preventDefault()}
    >
      <Login name={name} done={done} />
    </dialog>
  );
}
export function Login({
  name,
  done,
  children,
}: {
  /** The person who was signed in. Only given inside the workspace. */
  name?: string;
  done: () => void;
  children?: ReactNode;
}) {
  const [visible, reveal] = useState(false);
  const [error, setError] = useState(""),
    [busy, wait] = useState(false);
  return (
    <div
      className="login"
      role={name === undefined ? "main" : undefined}
      aria-label={name === undefined ? t("Sign in") : undefined}
    >
      <section className="story-intro" aria-label={t("Explore Script Orchard")}>
        <p className="motto">
          <T
            text="From the first scene<1/>to the <2>final draft.</2>"
            parts={{ 1: <br />, 2: <em /> }}
          />
        </p>
        <p>
          {t(
            "A private writing studio for novels, screenplays and interactive stories.",
          )}
        </p>
        <ul>
          <li>
            <BookOpen />
            <div>
              <strong>{t("Plan and write")}</strong>
              {t("Arrange scene cards, then draft chapters side by side.")}
            </div>
          </li>
          <li>
            <LibraryBig />
            <div>
              <strong>{t("Build your story bible")}</strong>
              {t("Follow characters, maps and timelines across a series.")}
            </div>
          </li>
          <li>
            <MessagesSquare />
            <div>
              <strong>{t("Revise together")}</strong>
              {t("Compare drafts, discuss passages and review changes.")}
            </div>
          </li>
          <li>
            <GitFork />
            <div>
              <strong>{t("Explore different endings")}</strong>
              {t("Play through dialogue choices and test their consequences.")}
            </div>
          </li>
        </ul>
      </section>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          wait(true);
          setError("");
          const password = new FormData(e.currentTarget).get("password");
          try {
            await api("login", "POST", {
              password,
              code: new FormData(e.currentTarget).get("code"),
              name: new FormData(e.currentTarget).get("username"),
            });
            done();
          } catch (e: any) {
            // The words of the server also decide what the form shows.
            const { message } = e;
            setError(
              message === "Sign in to continue"
                ? "Check your username and password."
                : message,
            );
          } finally {
            wait(false);
          }
        }}
      >
        <h1>
          <Brand />
        </h1>
        <p className="login-intro">
          {name === undefined
            ? t("Sign in to your writing workspace")
            : t("Your session ended. Sign in to save changes.")}
        </p>
        <label>
          {t("Username")}
          <input
            name="username"
            autoComplete="username"
            defaultValue={name}
            placeholder={t("Leave blank for owner")}
          />
        </label>
        <div className="login-secret">
          <label htmlFor="workspace-password">{t("Workspace password")}</label>
          <div>
            <input
              id="workspace-password"
              name="password"
              autoFocus
              autoComplete="current-password"
              type={visible ? "text" : "password"}
              required
            />
            <button
              type="button"
              aria-label={visible ? t("Hide password") : t("Show password")}
              onClick={() => reveal((v) => !v)}
            >
              {visible ? <EyeOff /> : <Eye />}
            </button>
          </div>
        </div>
        <details open={error.includes("authenticator") || undefined}>
          <summary>{t("Two-step sign-in")}</summary>
          <label>
            {t("Authenticator or recovery code")}
            <input name="code" autoComplete="one-time-code" />
          </label>
        </details>
        {error && <p role="alert">{t(error)}</p>}
        <button className="primary" disabled={busy}>
          {busy ? t("Signing in…") : t("Sign in")}
        </button>
        {!window.orchard && (
          <Suspense>
            <PasskeySignIn second={error.includes("passkey")} done={done} />
          </Suspense>
        )}
        <details className="login-help">
          <summary>{t("First time signing in?")}</summary>
          <p>
            <T
              text="Workspace owners can leave the username blank and use the password set in <1/>. For a local installation, find it in <2/>. Invited writers should use the credentials from their workspace owner."
              parts={{ 1: <code>WRITER_PASSWORD</code>, 2: <code>.env</code> }}
            />
          </p>
          <p>
            <T
              text="If you own the workspace and forgot a password you chose later in Settings, set a new <1/> on the server and restart it."
              parts={{ 1: <code>WRITER_PASSWORD</code> }}
            />
          </p>
        </details>
        {children}
      </form>
    </div>
  );
}
export function OfflineUnlock({ done }: { done: (value: Snapshot) => void }) {
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  const field = useRef<HTMLInputElement>(null);
  async function open() {
    if (busy || !field.current) return;
    const phrase = field.current.value;
    if (!phrase) {
      fail(t("Enter your offline passphrase."));
      field.current.focus();
      return;
    }
    wait(true);
    fail("");
    try {
      done(await unlock(phrase));
    } catch {
      fail(
        t(
          "Unable to unlock this project. Check the passphrase and use the same browser and site where you enabled offline writing.",
        ),
      );
    } finally {
      wait(false);
    }
  }
  return (
    <details>
      <summary>{t("Open an offline copy")}</summary>
      <label>
        {t("Offline passphrase")}
        <input
          ref={field}
          type="password"
          autoComplete="off"
          placeholder={t("Offline passphrase")}
          aria-label={t("Unlock offline passphrase")}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void open();
            }
          }}
          onChange={() => fail("")}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <button type="button" disabled={busy} onClick={open}>
        {busy ? t("Unlocking…") : t("Unlock offline")}
      </button>
    </details>
  );
}

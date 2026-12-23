import { Eye, EyeOff } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import type { GivenRole } from "../server/access";
import { linkToken } from "./linkToken";
import { projectAddress } from "./route";
import { longDate } from "./dates";
import { remember, T, t } from "./i18n";

type Invitation = {
  sender: string;
  expires: number;
  projects: { title: string; role: GivenRole }[];
  /** The account that is signed in on this browser. */
  signedIn?: string;
};
const kept = linkToken("invitation", "/join");
const first = kept.take();
const unreachable =
  "Couldn’t reach the server. Check your connection and try again.";

class Ended extends Error {}
async function call(path: string, data: object) {
  let response: Response;
  try {
    response = await fetch("/api/" + path, {
      method: "POST",
      headers: { "X-Writer": "1", "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  } catch {
    throw Error(unreachable);
  }
  const answer = await response.json().catch(() => ({}));
  // A sentence with values in it comes with its pattern.
  if (answer.text && answer.values) remember(answer, answer.error);
  if (response.ok) return answer;
  const message =
    answer.error || t("The server could not answer. Try again in a moment.");
  throw response.status === 410 ? new Ended(message) : Error(message);
}
// i18n
const allowed: Record<GivenRole, string> = {
  viewer: "You can read it.",
  commenter: "You can read it and comment on it.",
  editor: "You can write on it.",
  "co-owner": "You run it together with the owner.",
};

/** The page behind an invitation. */
export function JoinPage() {
  const [token] = useState(first);
  const [invitation, set] = useState<Invitation>(),
    [ended, end] = useState(
      token
        ? ""
        : t(
            "Open the link in your invitation. Copy all of it if you paste it into the address bar.",
          ),
    ),
    [ready, finish] = useState<{ name: string; signedIn: string }>(),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  useEffect(() => {
    if (!token || ended || ready) return;
    const look = () =>
      call("invitation", { token }).then(
        (found) => {
          set(found);
          fail("");
        },
        (e) => (e instanceof Ended ? end(t(e)) : fail(t(e))),
      );
    void look();
    // Somebody may have signed in meanwhile, in another tab.
    const back = () => document.hidden || void look();
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [token, ended, ready]);

  async function answer(path: string, data: object) {
    if (busy) return;
    wait(true);
    fail("");
    try {
      const { name, book, signedIn } = await call(path, { token, ...data });
      kept.drop();
      if (signedIn) finish({ name, signedIn });
      else location.assign(projectAddress(book));
    } catch (e: any) {
      if (e instanceof Ended) {
        kept.drop();
        end(t(e));
      } else fail(t(e));
    }
    wait(false);
  }
  if (ended || ready)
    return (
      <main className="book-card" role="alert">
        <h1>
          {ready
            ? t("The account {name} is ready", { name: ready.name })
            : token
              ? t("This invitation doesn’t work")
              : t("This page needs an invitation")}
        </h1>
        <p>
          {ready
            ? t(
                "You are still signed in as {name} in this browser. Sign out there to use the new account.",
                { name: ready.signedIn },
              )
            : ended}
        </p>
        <a href="/">{ready ? t("Go to the workspace") : t("Go to sign in")}</a>
      </main>
    );
  if (!invitation)
    return (
      <main className="book-card">
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button onClick={() => location.reload()}>{t("Try again")}</button>
          </>
        ) : (
          <p role="status">{t("Opening your invitation…")}</p>
        )}
      </main>
    );
  const { sender, projects, expires, signedIn } = invitation;
  const form = (
    <NewAccount
      busy={busy}
      send={(data) => answer("invitation/accept", data)}
    />
  );
  return (
    <main className="book-card">
      <h1>{t("{sender} invites you to Script Orchard", { sender })}</h1>
      <p>
        {t(
          "A private writing studio for novels, screenplays and interactive stories. The invitation works once, until {day}.",
          { day: longDate(expires) },
        )}
      </p>
      <ul className="book-invited">
        {projects.map((project, i) => (
          <li key={i}>
            <strong dir="auto">{project.title.trim() || t("Untitled")}</strong>
            <small>{t(allowed[project.role])}</small>
          </li>
        ))}
      </ul>
      {error && <p role="alert">{error}</p>}
      {signedIn && signedIn !== "owner" ? (
        <>
          <button
            className="primary"
            disabled={busy}
            onClick={() => answer("invitation/join", {})}
          >
            {t("Join as {name}", { name: signedIn })}
          </button>
          <details>
            <summary>{t("Create another account instead")}</summary>
            {form}
          </details>
        </>
      ) : (
        <>
          {form}
          <p>
            <small>
              <T
                text="Do you have an account here? <1>Sign in</1> and come back to this tab."
                parts={{
                  // oxlint-disable-next-line jsx-a11y/anchor-has-content, jsx-a11y/control-has-associated-label -- its words are in the text
                  1: <a href="/" target="_blank" rel="noreferrer" />,
                }}
              />
            </small>
          </p>
        </>
      )}
    </main>
  );
}

function NewAccount({
  busy,
  send,
}: {
  busy: boolean;
  send: (data: { name: string; password: string }) => void;
}) {
  const [visible, reveal] = useState(false);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    send({
      name: String(data.get("username")),
      password: String(data.get("password")),
    });
  }
  return (
    <form onSubmit={submit}>
      <label>
        {t("Username")}
        <input
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          pattern="\s*[A-Za-z0-9_.\-]{2,32}\s*"
          title={t("2 to 32 letters, digits, dots, dashes or underscores")}
          aria-describedby="username-hint"
          required
        />
        <small id="username-hint">
          {t(
            "2 to 32 letters, digits, dots, dashes or underscores. Others see it beside what you write.",
          )}
        </small>
      </label>
      <div className="book-secret">
        <label htmlFor="new-password">{t("Password")}</label>
        <div>
          <input
            id="new-password"
            name="password"
            type={visible ? "text" : "password"}
            autoComplete="new-password"
            minLength={16}
            maxLength={256}
            aria-describedby="password-hint"
            required
          />
          <button
            type="button"
            aria-label={visible ? t("Hide password") : t("Show password")}
            onClick={() => reveal(!visible)}
          >
            {visible ? <EyeOff /> : <Eye />}
          </button>
        </div>
        <small id="password-hint">
          {t("At least 16 characters. Four or five words in a row work well.")}
        </small>
      </div>
      <button className="primary" disabled={busy}>
        {busy ? t("Creating account…") : t("Create account")}
      </button>
    </form>
  );
}

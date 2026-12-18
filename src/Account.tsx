import { useState } from "react";
import { ask } from "./ui";
import { api, type Studio } from "./store";
// Password change and session controls for the signed-in account.
export function Account({ s }: { s: Studio }) {
  const owner = s.user.role === "owner";
  const [current, setCurrent] = useState(""),
    [next, setNext] = useState(""),
    [again, setAgain] = useState(""),
    [status, say] = useState(""),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  async function run(task: () => Promise<string>) {
    wait(true);
    fail("");
    say("");
    try {
      say(await task());
    } catch (e: any) {
      fail(e.message);
    } finally {
      wait(false);
    }
  }
  const revoked = (n: number) =>
    n === 1 ? "1 other session" : n + " other sessions";
  return (
    <details>
      <summary>Password and devices</summary>
      {owner ? (
        <p>
          The owner password is <code>WRITER_PASSWORD</code> in the server’s{" "}
          <code>.env</code> file or container environment. To change it, edit
          that value and restart the server. Every device then signs in again.
        </p>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (next !== again) return fail("The new passwords do not match.");
            void run(async () => {
              const result = await api<{ revoked: number }>(
                "password",
                "POST",
                { current, password: next },
              );
              setCurrent("");
              setNext("");
              setAgain("");
              return (
                "Password changed. Signed out " + revoked(result.revoked) + "."
              );
            });
          }}
        >
          <label>
            Current password
            <input
              type="password"
              autoComplete="current-password"
              required
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
            />
          </label>
          <label>
            New password · 16+ characters
            <input
              type="password"
              autoComplete="new-password"
              required
              minLength={16}
              maxLength={256}
              value={next}
              onChange={(e) => setNext(e.target.value)}
            />
          </label>
          <label>
            Repeat new password
            <input
              type="password"
              autoComplete="new-password"
              required
              minLength={16}
              maxLength={256}
              value={again}
              onChange={(e) => setAgain(e.target.value)}
            />
          </label>
          <button disabled={busy || !current || !next || !again}>
            Change password
          </button>
        </form>
      )}
      <p>
        Signed in elsewhere, such as a shared or lost device? End every other
        session for this account. This browser stays signed in.
      </p>
      <button
        disabled={busy}
        onClick={async () => {
          if (
            await ask({
              title: "Sign out other devices?",
              body: "Other browsers and the Desktop Bridge must sign in again. Unsynced edits there stay in their offline copies.",
              confirm: "Sign out others",
            })
          )
            void run(async () => {
              const result = await api<{ revoked: number }>(
                "sessions/revoke-others",
                "POST",
              );
              return "Signed out " + revoked(result.revoked) + ".";
            });
        }}
      >
        Sign out other devices
      </button>
      {status && <small role="status">{status}</small>}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
// Owner action in Writer accounts. Keeps access rules and two-step sign-in.
export function ResetPassword({ name }: { name: string }) {
  const [open, toggle] = useState(false),
    [password, set] = useState(""),
    [status, say] = useState(""),
    [busy, wait] = useState(false);
  if (!open)
    return (
      <>
        <button type="button" onClick={() => toggle(true)}>
          Reset password
        </button>
        {status && <small role="status">{status}</small>}
      </>
    );
  return (
    <form
      className="flow"
      onSubmit={async (e) => {
        e.preventDefault();
        wait(true);
        try {
          await api("accounts/password", "POST", { name, password });
          set("");
          toggle(false);
          say(name + " must sign in with the new password.");
        } catch (err: any) {
          say(err.message);
        } finally {
          wait(false);
        }
      }}
    >
      <input
        type="password"
        aria-label={"New password for " + name}
        autoComplete="new-password"
        placeholder="New password · 16+ characters"
        required
        minLength={16}
        maxLength={256}
        value={password}
        onChange={(e) => set(e.target.value)}
      />
      <button disabled={busy}>Set password</button>
      <button type="button" onClick={() => toggle(false)}>
        Cancel
      </button>
      {status && <small role="status">{status}</small>}
    </form>
  );
}

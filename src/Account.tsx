import { useState } from "react";
import { PasswordForm } from "./Password";
import { Sessions } from "./Sessions";
import { api, type Studio } from "./store";
// Password change and session controls for the signed-in account.
export function Account({ s }: { s: Studio }) {
  const [open, toggle] = useState(false),
    [changes, count] = useState(0);
  return (
    <details onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>Password and devices</summary>
      {open && (
        <>
          <PasswordForm
            owner={s.user.role === "owner"}
            done={() => count((n) => n + 1)}
          />
          <Sessions key={changes} />
        </>
      )}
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
          const { passkeys } = await api("accounts/password", "POST", {
            name,
            password,
          });
          set("");
          toggle(false);
          say(
            name +
              " must sign in with the new password." +
              (passkeys ? " Their passkeys were removed." : ""),
          );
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

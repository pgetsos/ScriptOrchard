import { useState } from "react";
import { PasswordForm } from "./Password";
import { Sessions } from "./Sessions";
import { api, type Studio } from "./store";
import { t } from "./i18n";
// Password change and session controls for the signed-in account.
export function Account({ s }: { s: Studio }) {
  const [open, toggle] = useState(false),
    [changes, count] = useState(0);
  return (
    <details
      data-setting="password"
      onToggle={(e) => toggle(e.currentTarget.open)}
    >
      <summary>{t("Password and devices")}</summary>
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
          {t("Reset password")}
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
            passkeys
              ? t(
                  "{name} must sign in with the new password. Their passkeys were removed.",
                  { name },
                )
              : t("{name} must sign in with the new password.", { name }),
          );
        } catch (err: any) {
          say(t(err));
        } finally {
          wait(false);
        }
      }}
    >
      <input
        type="password"
        aria-label={t("New password for {name}", { name })}
        autoComplete="new-password"
        placeholder={t("New password · 16+ characters")}
        required
        minLength={16}
        maxLength={256}
        value={password}
        onChange={(e) => set(e.target.value)}
      />
      <button disabled={busy}>{t("Set password")}</button>
      <button type="button" onClick={() => toggle(false)}>
        {t("Cancel")}
      </button>
      {status && <small role="status">{status}</small>}
    </form>
  );
}

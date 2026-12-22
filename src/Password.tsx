import "./accounts.css";
import { useState } from "react";
import { api } from "./store";

const revoked = (n: number) =>
  n === 1 ? "1 other session" : n + " other sessions";

/** Changes the password of the signed-in account. */
export function PasswordForm({
  owner,
  done,
}: {
  owner: boolean;
  /** Other devices were signed out. */
  done: () => void;
}) {
  const [current, setCurrent] = useState(""),
    [next, setNext] = useState(""),
    [again, setAgain] = useState(""),
    [status, say] = useState(""),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  async function change() {
    if (next !== again) return fail("The new passwords do not match.");
    wait(true);
    fail("");
    say("");
    try {
      const result = await api<{ revoked: number }>("password", "POST", {
        current,
        password: next,
      });
      setCurrent("");
      setNext("");
      setAgain("");
      say("Password changed. Signed out " + revoked(result.revoked) + ".");
      done();
    } catch (e: any) {
      fail(e.message);
    } finally {
      wait(false);
    }
  }
  const field = (
    label: string,
    value: string,
    set: (value: string) => void,
    fresh = true,
  ) => (
    <label>
      {label}
      <input
        type="password"
        autoComplete={fresh ? "new-password" : "current-password"}
        required
        minLength={fresh ? 16 : undefined}
        maxLength={256}
        value={value}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  );
  return (
    <form
      className="stack password-form"
      onSubmit={(e) => {
        e.preventDefault();
        void change();
      }}
    >
      {owner && (
        <small>
          The password you choose here replaces <code>WRITER_PASSWORD</code> for
          signing in. If you forget it, set a new <code>WRITER_PASSWORD</code>{" "}
          in the server’s environment and restart the server. That becomes your
          password again and signs out every device.
        </small>
      )}
      {field("Current password", current, setCurrent, false)}
      {field("New password · 16+ characters", next, setNext)}
      {field("Repeat new password", again, setAgain)}
      <button disabled={busy || !current || !next || !again}>
        Change password
      </button>
      {status && <small role="status">{status}</small>}
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

import { useEffect, useRef, useState } from "react";
import { t } from "./i18n";
import { signIn, signInSecond, unsupported } from "./passkey";
import { api } from "./store";

/**
 * Sign-in with a passkey, below the password. Shown when somebody uses
 * passkeys on this server, or when the password alone was not enough.
 */
export default function PasskeySignIn({
  second,
  done,
}: {
  /** The password was right and two-step sign-in is on. */
  second: boolean;
  done: () => void;
}) {
  const [site, set] = useState<string>(),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    api<{ site?: string }>("login/passkey")
      .then((x) => set(x.site))
      .catch(() => {});
  }, []);
  if (unsupported(site) || (!site && !second)) return null;
  async function start() {
    wait(true);
    fail("");
    try {
      const form = new FormData(button.current!.form!);
      const password = String(form.get("password") ?? "");
      if (second && password)
        await signInSecond(String(form.get("username") ?? ""), password);
      else await signIn();
      done();
    } catch (e: any) {
      fail(t(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <button
        type="button"
        ref={button}
        className="secondary passkey-sign-in"
        disabled={busy}
        onClick={() => void start()}
      >
        {busy
          ? t("Waiting for your passkey…")
          : second
            ? t("Continue with a passkey")
            : t("Sign in with a passkey")}
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

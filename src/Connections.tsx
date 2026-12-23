import { useState } from "react";
import { version } from "../package.json";
import { ApiEndpoint } from "./ApiEndpoint";
import { ProviderInfo, RecheckProviders } from "./Providers";
import { Group } from "./ui";
import { T, t } from "./i18n";

export function Connections() {
  return (
    <div className="connection-guide stack">
      <Group
        title={window.orchard ? t("Your assistants") : t("This workspace")}
        hint={t(
          "Choose a connected model in Assistant. Writing, planning and exports work without one.",
        )}
        action={<RecheckProviders />}
      >
        <div aria-live="polite">
          <ProviderInfo allowPair />
        </div>
      </Group>
      <h3 className="settings-heading">
        {window.orchard ? t("Other ways to connect") : t("Ways to connect")}
      </h3>
      {!window.orchard && (
        <details open>
          <summary>{t("Use a Codex or Claude subscription")}</summary>
          <ol>
            <li>
              {t(
                "Download Desktop Bridge {version} from the Releases page. Run the Windows installer or extract the portable archive for Windows or Linux.",
                { version },
              )}
            </li>
            <li>
              {t(
                "Install Codex or Claude Code and sign in to the provider you want to use.",
              )}
            </li>
            <li>
              <T
                text="Open Script Orchard Desktop Bridge from Start, run <1/> on portable Windows or <2/> on Linux. For a remote server, edit <3/> (copy the example if needed) and set <4/> to your HTTPS address or configure <5/> and <6/>. Use <7/> only if the server requires a bridge token. Remote HTTP requires explicit <8/> consent and exposes passwords and writing in transit."
                parts={{
                  1: <code>ScriptOrchard.exe</code>,
                  2: <code>./script-orchard-desktop-bridge.sh</code>,
                  3: <code>bridge.json</code>,
                  4: <code>appUrl</code>,
                  5: <code>ssh</code>,
                  6: <code>port</code>,
                  7: <code>tokenFile</code>,
                  8: <code>allowInsecureHttp</code>,
                }}
              />
            </li>
            <li>
              {t(
                "Choose Open workspace from the tray and sign in as owner. In Assistant, choose a model and review the context before sending.",
              )}
            </li>
          </ol>
          <small>
            <T
              text="The tray shows provider status and checks GitHub Releases daily. Choose Update now or enable automatic installation. Use <1/> with the command-line launcher for diagnostics. To use subscriptions on the website or phone, open Connect AI from the SSH bridge workspace and choose Pair subscriptions. For manual setup see OPERATIONS.md. Keep the computer awake and sign in as owner. Provider usage limits apply."
              parts={{ 1: <code>--check</code> }}
            />
          </small>
        </details>
      )}
      <ApiEndpoint />
      {!window.orchard && (
        <details>
          <summary>{t("Use Ollama")}</summary>
          <p>
            {t(
              "Start Ollama with a writing model on the server or the computer running the bridge. Return to Assistant and choose Refresh models.",
            )}
          </p>
        </details>
      )}
      <details>
        <summary>{t("Prepare prompts manually")}</summary>
        <p>
          {t(
            "In Assistant, type a question and choose Use Codex or Claude manually. Review the prompt, copy it into your provider’s app and paste the reply back to save it in Chats.",
          )}
        </p>
      </details>
    </div>
  );
}
export function HostedWorkspace({ close }: { close: () => void }) {
  const [address, type] = useState(
    () => localStorage.getItem("hosted-address") || "",
  );
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  return (
    <form
      className="stack hosted-form"
      onSubmit={async (e) => {
        e.preventDefault();
        wait(true);
        fail("");
        try {
          await window.orchard!.hosted(address);
          localStorage.setItem("hosted-address", address.trim());
          close();
        } catch (e: any) {
          fail(t(e));
          wait(false);
        }
      }}
    >
      <p>
        {t(
          "Work on a Script Orchard server that you or your team run. It opens in its own window, where you sign in to that server.",
        )}
      </p>
      <label>
        {t("Server address")}
        <input
          autoFocus
          required
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="writer.example.org"
          value={address}
          onChange={(e) => type(e.target.value)}
        />
      </label>
      <small>
        {t(
          "The hosted window needs a connection and cannot save offline drafts. Projects on this computer stay separate.",
        )}
      </small>
      {error && <p role="alert">{error}</p>}
      <div className="buttons flow">
        <div className="grow" />
        <button type="button" className="secondary" onClick={close}>
          {t("Cancel")}
        </button>
        <button className="primary" disabled={busy || !address.trim()}>
          {busy ? t("Connecting…") : t("Connect")}
        </button>
      </div>
    </form>
  );
}

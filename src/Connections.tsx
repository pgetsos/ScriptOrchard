import { useState } from "react";
import { version } from "../package.json";
import { ApiEndpoint } from "./ApiEndpoint";
import { ProviderInfo, RecheckProviders } from "./Providers";
import { Group } from "./ui";

export function Connections() {
  return (
    <div className="connection-guide stack">
      <Group
        title={window.orchard ? "Your assistants" : "This workspace"}
        hint="Choose a connected model in Assistant. Writing, planning and exports work without one."
        action={<RecheckProviders />}
      >
        <div aria-live="polite">
          <ProviderInfo allowPair />
        </div>
      </Group>
      <h3 className="settings-heading">
        {window.orchard ? "Other ways to connect" : "Ways to connect"}
      </h3>
      {!window.orchard && (
        <details open>
          <summary>Use a Codex or Claude subscription</summary>
          <ol>
            <li>
              Download Desktop Bridge {version} from the Releases page. Run the
              Windows installer or extract the portable archive for Windows or
              Linux.
            </li>
            <li>
              Install Codex or Claude Code and sign in to the provider you want
              to use.
            </li>
            <li>
              Open Script Orchard Desktop Bridge from Start, run{" "}
              <code>ScriptOrchard.exe</code> on portable Windows or{" "}
              <code>./script-orchard-desktop-bridge.sh</code> on Linux. For a
              remote server, edit <code>bridge.json</code> (copy the example if
              needed) and set <code>appUrl</code> to your HTTPS address or
              configure <code>ssh</code> and <code>port</code>. Use{" "}
              <code>tokenFile</code> only if the server requires a bridge token.
              Remote HTTP requires explicit <code>allowInsecureHttp</code>{" "}
              consent and exposes passwords and writing in transit.
            </li>
            <li>
              Choose Open workspace from the tray and sign in as owner. In
              Assistant, choose a model and review the context before sending.
            </li>
          </ol>
          <small>
            The tray shows provider status and checks GitHub Releases daily.
            Choose Update now or enable automatic installation. Use{" "}
            <code>--check</code> with the command-line launcher for diagnostics.
            To use subscriptions on the website or phone, open Connect AI from
            the SSH bridge workspace and choose Pair subscriptions. For manual
            setup see OPERATIONS.md. Keep the computer awake and sign in as
            owner. Provider usage limits apply.
          </small>
        </details>
      )}
      <ApiEndpoint />
      {!window.orchard && (
        <details>
          <summary>Use Ollama</summary>
          <p>
            Start Ollama with a writing model on the server or the computer
            running the bridge. Return to Assistant and choose Refresh models.
          </p>
        </details>
      )}
      <details>
        <summary>Prepare prompts manually</summary>
        <p>
          In Assistant, type a question and choose Use Codex or Claude manually.
          Review the prompt, copy it into your provider’s app and paste the
          reply back to save it in Chats.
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
          fail(e.message);
          wait(false);
        }
      }}
    >
      <p>
        Work on a Script Orchard server that you or your team run. It opens in
        its own window, where you sign in to that server.
      </p>
      <label>
        Server address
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
        The hosted window needs a connection and cannot save offline drafts.
        Projects on this computer stay separate.
      </small>
      {error && <p role="alert">{error}</p>}
      <div className="buttons flow">
        <div className="grow" />
        <button type="button" className="secondary" onClick={close}>
          Cancel
        </button>
        <button className="primary" disabled={busy || !address.trim()}>
          {busy ? "Connecting…" : "Connect"}
        </button>
      </div>
    </form>
  );
}

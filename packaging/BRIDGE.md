# Script Orchard Bridge

The portable bridge connects a Script Orchard server to AI tools and a Godot project on your computer. It includes the Node.js runtime and web editor. Start the server separately. Your workspace stays on that server.

## Quick start

1. Download the archive for your system and compare its SHA-256 digest with the release's `SHA256SUMS`. On Windows use `Get-FileHash` in PowerShell. On Linux use `sha256sum`.
2. Extract the whole archive into a new folder. Use Windows x64, or Linux x64 with glibc 2.28 or newer. The launchers are unsigned.
3. Start your local Docker workspace on port 3017. For other connections, see below.
4. On Windows double-click **NovelWriter-Bridge.cmd**. On Linux run `./novelwriter-bridge.sh` from the extracted directory.
5. Sign in at [the local bridge](http://127.0.0.1:3019). Keep the terminal open. Press Ctrl+C to stop.

## Choose a server

To keep your settings, copy `bridge.example.json` to `bridge.json` beside the launcher and edit the copy. A Node server typically uses port 3000. You can also pass options directly.

```powershell
.\NovelWriter-Bridge.cmd --port 3000
.\NovelWriter-Bridge.cmd --ssh author@server --port 3017
```

```sh
./novelwriter-bridge.sh --port 3000
./novelwriter-bridge.sh --ssh author@server --port 3017 --no-open
```

With SSH, use a trusted host with OpenSSH, a verified host key and a working key-based login. Use a host alias for custom SSH ports. The bridge forwards the remote server to loopback port 3018. If SSH disconnects, restart the bridge. Only connect to servers you trust. Leave the bridge on loopback. Do not expose it through a proxy or a public port.

Use `--check` to verify the server without starting a browser. Use `--help` for the available options. If port 3019 is in use, stop the existing bridge or choose `--bridge-port 3020`. Use the default 3019 for the optional paired Ollama relay.

## Remote HTTPS and authentication

Set **appUrl** in `bridge.json` to a trusted HTTPS origin. Keep **ssh** empty for this mode. The URL must point to the root of your server. It takes precedence over the stored local port. An explicit `--port` or SSH target cannot be combined with a URL.

```json
{
  "appUrl": "https://writer.example.org",
  "bridgePort": 3019,
  "openBrowser": true
}
```

Use `--app-url https://writer.example.org --check` for a one-time test with no saved settings. The bridge refuses redirects and plain HTTP outside loopback. For a server behind an interactive sign-in page such as Cloudflare Access, use SSH unless your network can reach the app directly over trusted HTTPS. Your browser's existing access cookies do not transfer to the bridge. Leave your access policy in place.

### Optional bridge-only server

By default, the server requires the workspace login, including any configured two-step verification. The local bridge listens on 127.0.0.1 and checks browser origin and host. Only owners can run local subscription tools. SSH additionally requires a trusted key.

For a **dedicated server accessed only through bridges**, set `WRITER_BRIDGE_TOKEN` on the server to a unique random token. For example, generate 32 random bytes with `openssl rand -hex 32`. Restart the server. **This blocks direct browser API access**, including the regular sign-in form, and other API clients without the token. Leave it unset for mixed browser and bridge access.

Save the same value alone in a private file on the bridge computer. Set `"tokenFile": "C:/Users/author/bridge.key"` or `"tokenFile": "/home/author/.config/orchard/bridge.key"` in your settings. Restrict the file to your OS account. Relative paths resolve beside the launcher. Use a different token per server. Never include a password, provider credential or Docker token. The token is sent as an Authorization header only to the configured API. It does not replace the workspace login. To rotate it, replace it at both ends and restart both processes. Keep settings, private files and local data out of release archives.

### Check provider sign-ins

Run `NovelWriter-Bridge.cmd --check` on Windows or `./novelwriter-bridge.sh --check` on Linux. It checks server access and reports both CLI sign-ins without generating text. A missing provider is optional.

- **CLI not found** means the executable could not be located. Install the native CLI or set the executable path below.
- **Sign in required** means you should check `codex login status` or `claude auth status` in your own terminal. Use `codex login` with ChatGPT or `claude auth login` with a Claude subscription.
- **Connected** means the CLI reported the expected account type. Availability of specific models, credits and quotas is determined by the provider. A failed check can also mean that the CLI is out of date or timed out.

After signing in at the local bridge address, open **Settings → Connect AI → Recheck**. Codex usage windows appear when available. Claude account limits may require checking the provider directly.

## Optional integrations

- **AI**. Install and sign in to Codex or Claude Code separately. The bridge detects their native executables on PATH. You can set `WRITER_CODEX` or `WRITER_CLAUDE` to the full executable path before launch. If the CLI is installed outside PATH, set `claudePath` or `codexPath` in your own `bridge.json` to an absolute path to the native executable. Check these paths before launching. Only use settings you created yourself. Restart the bridge after installing tools. As owner, open Assistant to check available models. The release includes no credentials, subscription CLI or AI model.
- **Ollama**. An existing local installation defaults to port 11434. Set `ollamaPort` in your settings for a different port.
- **Godot**. Set `godot` to the absolute folder containing `project.godot`. Use forward slashes in Windows paths in JSON. As owner, open Game → Export and confirm the target before syncing.
- **Storage**. Startup prints the server-specific private folder under your local app data on Windows or XDG state directory on Linux. It can contain private job data. If a trusted SSH server uses the optional compute relay, place its `compute.key` here. See OPERATIONS.md in the included source archive. Do not share that folder or your configuration.
- **Upgrade**. Stop the bridge, extract a fresh matching release and copy only your own `bridge.json`. Use the same server name and port to keep your data folder. The source checkout also offers a Windows tray option.

The application is licensed under AGPLv3. See LICENSE, source.zip, runtime/LICENSE and THIRD-PARTY-NOTICES.txt.

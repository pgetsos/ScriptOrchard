# Script Orchard Desktop Bridge

Desktop Bridge connects a Script Orchard server to AI tools and a Godot project on your computer. It includes the Node.js runtime and web editor. Start the server separately. Your workspace stays on that server.

## Quick start

[Code signing policy](https://github.com/pgetsos/ScriptOrchard/blob/master/CODE_SIGNING.md) · [Privacy policy](https://github.com/pgetsos/ScriptOrchard/blob/master/PRIVACY.md)

Start the Script Orchard server first. Choose a matching [release](https://github.com/pgetsos/ScriptOrchard/releases/latest) and compare the download with `SHA256SUMS` using PowerShell `Get-FileHash` or Linux `sha256sum`. The DEB, AppImage and RPM have separate `.sha256` files. Only the RPM carries a package signature.

### Windows installer

1. Run the Windows x64 file ending in `-Setup.exe`. It installs for your account without administrator rights and adds **Script Orchard Desktop Bridge** to Start.
2. Select this computer (Docker port 3017 or Node port 3000), HTTPS (host only, normally port 443), or SSH (trusted alias and server port). The browser port defaults to 3019. SSH reserves local port 3018. See [HTTP on a trusted network](#http-on-a-trusted-network) before choosing HTTP.
3. Choose whether to start at Windows sign-in and create a desktop shortcut. Finish setup and use the tray icon to **Open workspace**. The installer starts quietly. If the network is unavailable at sign-in, the tray retries each minute.
4. To change shortcuts or startup, quit the tray and rerun setup. It keeps `bridge.json`. Use **Edit bridge settings** and **Restart bridge** to change connections. The default installation folder is `%LOCALAPPDATA%\Programs\Script Orchard Desktop Bridge`.
5. To uninstall, choose **Quit** in the tray, then remove Script Orchard Desktop Bridge in Windows **Settings → Apps → Installed apps**. Settings, downloaded updates and per-server data are retained. The server and projects are separate.

### Debian and AppImage x86-64

Download your preferred Bridge file and its matching `.sha256` file into the same folder. Run the commands for that format from the download folder. Stop if checksum verification fails.

On Debian or Ubuntu, install the package and open **Script Orchard Desktop Bridge** from the applications menu.

```sh
file=script-orchard-desktop-bridge_1.0.1_amd64.deb
sha256sum -c "$file.sha256" && sudo apt install "./$file"
```

Remove it with `sudo apt remove script-orchard-desktop-bridge`. This keeps your personal settings.

For the AppImage, run the file as your regular user.

```sh
file=ScriptOrchard-DesktopBridge-1.0.1-linux-x64.AppImage
sha256sum -c "$file.sha256" && chmod +x "$file" && "./$file"
```

The AppImage and the portable archive need the system library `libatomic`, which most desktops have. If the bridge ends with an error about `libatomic.so.1`, install `libatomic1` on Debian, Ubuntu or openSUSE, or `libatomic` on Fedora and RHEL. The DEB and RPM install it by themselves.

If FUSE is unavailable, use `"./$file" --appimage-extract-and-run` after verification. The graphical launcher needs Python 3 with PyGObject and GTK 3. Without them, launch from a terminal for console mode. Quit before switching formats. The AppImage, DEB and RPM share per-user settings under `$XDG_DATA_HOME/script-orchard-desktop-bridge` (normally `~/.local/share/script-orchard-desktop-bridge`).

### openSUSE and RHEL x86-64

Download the highest RPM revision and its matching `.rpm.sha256` and `.rpm.pub.asc` files into the same folder. For 1.0.1, use signed revision 3 on both distributions. It includes the fallback for systems without `xdg-utils`. Run the checksum command in the download folder, changing the filename to match your release.

```sh
file=script-orchard-desktop-bridge-1.0.1-3.x86_64.rpm
sha256sum -c "$file.sha256"
```

Run `gpg --show-keys --fingerprint "$file.pub.asc"` and compare the full fingerprint with the publisher’s fingerprint from a separate trusted source. The project RPM signing key is `A107 387D 8201 C727 C2DD 5C05 4708 044D 703E B4B1`. Only if they match, run `sudo rpmkeys --import "$file.pub.asc"` and then `rpmkeys --checksig --verbose "$file"`. Check that the signature from the expected key passes.

Install in the same terminal once verification succeeds. The original 0.10.0 revisions 1 and 2 are unsigned and may trigger a package manager warning.

| Distribution | Install | Remove |
| --- | --- | --- |
| openSUSE Leap or Tumbleweed | `sudo zypper install "./$file"` | `sudo zypper remove script-orchard-desktop-bridge` |
| RHEL 9 or 10 | `sudo dnf install "./$file"` | `sudo dnf remove script-orchard-desktop-bridge` |

Launch **Script Orchard Desktop Bridge** from the applications menu or run `script-orchard-desktop-bridge` as your regular user. Use `--console` for a terminal session. The release checks run in containers, including Red Hat Universal Base Images for RHEL. Opening a browser or text editor requires a graphical session with default applications configured.

Choose **Edit bridge settings** to create or edit `bridge.json`. The RPM keeps settings and in-app updates in `~/.local/share/script-orchard-desktop-bridge/` (or under `$XDG_DATA_HOME`). To configure a server before first launch, run `script-orchard-desktop-bridge --version` and copy `bridge.example.json` to `bridge.json` in that directory. The newer of the system version and an in-app update runs. Quit the bridge before upgrading or removing the RPM. Removal keeps your user data.

### Portable Windows and Linux

Extract the complete archive to a private, writable folder. On Windows x64 double-click **ScriptOrchard.exe**. On Linux x64 with glibc 2.28 or newer, run `./script-orchard-desktop-bridge.sh`. The default server is local Docker on port 3017. Configure a different server before launching if needed. Portable packages do not register startup or shortcuts.

**Experimental:** archives ending in `linux-arm64`, `macos-arm64` and `macos-x64` pass an automatic start test only, and Apple has not checked them. On macOS, extract the archive, run `xattr -dr com.apple.quarantine` on the folder and start `./script-orchard-desktop-bridge.sh` in Terminal. There is no menu bar icon. Please report what works.

Choose **Open workspace** from the tray and sign in. The default address is [the local bridge](http://127.0.0.1:3019). Choose **Quit** before switching between installations.

## Tray and updates

Right-click the icon for the installed version, server connection, ChatGPT and Claude status, and update controls. Choose **Refresh connections** after signing in. The tray rechecks once per minute and connects again after sleep or a lost SSH connection. **Edit bridge settings** opens your local JSON file. Save it and choose **Restart bridge**. Changes to the server address can require a new workspace login.

On Windows the tray uses .NET Framework 4.8. Use `ScriptOrchard-DesktopBridge.cmd` for command-line options. Linux desktops need Python 3, PyGObject, GTK 3 and a tray host. On Debian or Ubuntu install `python3-gi gir1.2-gtk-3.0 gir1.2-ayatanaappindicator3-0.1`. The bridge falls back to a status window if a tray is unavailable, or console mode without GTK or a graphical session.

- The desktop and managed console check the packaged GitHub repository for its latest stable release at startup and every 24 hours. **Check for updates** also works on demand. Public releases need no GitHub account. For private repositories, sign into GitHub CLI and set `"githubCli": true` in your settings. This permits fallback to the CLI when anonymous access is refused. No workspace data is sent to GitHub.
- **Update now** downloads the archive for your system. **Install updates automatically** is off by default. When enabled it installs only if the workspace reports that exact version. Unknown or different server versions produce a warning. Finish pending requests and save your work before updating. Manual updates can still be selected if the server is a different version.
- Downloads are compared with the release `SHA256SUMS` and any GitHub asset digest. A build that contains `app/packaging/update-key.pub` also requires a valid signature from the holder of that key and refuses anything else, including an older version offered as new. Without this file the tray says **updates are not signed**, and the checks trust the GitHub publisher alone. The candidate runs in a separate folder. If it cannot start, connect or pass its initial health check, the manager restores the previous worker. A failed automatic installation needs a manual retry for that release.
- After you install a newer package, that version runs, even if an older in-app update is still there. Left-overs of interrupted updates are removed at the next start.
- Keep the original folder, including its hidden `.updates` directory. The top-level `bridge.json`, token file, CLI logins and server-specific job data stay in place. Reopen the editor after updating. Quit and reopen the same launcher to use updated tray controls.
- For a headless installation, run the command-line launcher with `--console` and your usual flags. Enter `check`, `update`, `auto` (toggle automatic installs), `pause`, `refresh`, `restart` or `quit`. Use `--check-updates` for one release check without running the bridge. Passing connection flags alone starts the basic foreground worker without the manager.

## Limit your subscription prompts

The tray and **Settings → AI** show how many prompts went to Codex and Claude today, from this computer and from a paired website together. Choose **Pause subscription prompts** in the tray, or **Pause prompts** in Settings, to refuse new ones until you resume. A reply that is already running finishes. The pause also holds after a restart.

To set a daily limit, add `"dailyPrompts": 50` to `bridge.json` and restart the bridge. The count starts again at midnight. `0` means no limit. Ollama is not counted.

## Choose a server

If the installer has already created `bridge.json`, edit that file. Otherwise copy `bridge.example.json` to `bridge.json` beside the launcher and edit the copy. A Node server typically uses port 3000. You can also pass options directly.

```powershell
.\ScriptOrchard-DesktopBridge.cmd --port 3000
.\ScriptOrchard-DesktopBridge.cmd --ssh author@server --port 3017
```

```sh
./script-orchard-desktop-bridge.sh --port 3000
./script-orchard-desktop-bridge.sh --ssh author@server --port 3017 --no-open
```

With SSH, use a trusted host with OpenSSH, a verified host key and a working key-based login. Use a host alias for custom SSH ports. The bridge forwards the remote server to loopback port 3018. If SSH disconnects, the tray and `--console` try again every minute. Only connect to servers you trust. Leave the bridge on loopback. Do not expose it through a proxy or a public port.

Use `--check` to verify the server without starting a browser. Use `--help` for the available options. If port 3019 is in use, the message says whether another bridge or another program has it. Stop that one or choose `--bridge-port 3020`. The paired relay works with any browser port in SSH mode.

## Use subscriptions from another device

For the local workspace alone, choose **Open workspace** and sign in as owner. To use the same subscription from the server website or an installed web app, pair the bridge once.

1. Use version 0.8.1 or later on both ends. Ask the server administrator to enable `DESKTOP_COMPUTE=1`. Use a trusted SSH connection with `appUrl` empty. The browser port can be changed independently of the SSH tunnel on port 3018.
2. With the latest matching server and bridge builds, choose **Open workspace** from the tray, sign in as owner and open **Settings → AI → Pair subscriptions**. The bridge finds the Docker container by its published port over SSH, verifies its key and saves `subscriptions.key` in its own data folder. The SSH account needs existing Docker access. For other setups use the manual instructions in OPERATIONS.md.
3. For unattended setup on a trusted host, set `"autoPairSubscriptions": true` in `bridge.json` alongside the saved SSH host and port. Restart the bridge. This option defaults to off and runs only when the subscriptions file is absent. Existing keys are never replaced. Ollama and backups stay separate.
4. Start the bridge and keep the computer awake. On the website, sign in as owner. Open **Settings → AI → Recheck** and look for **Paired computer via SSH**. In **Assistant**, refresh models and try a short prompt. Other writers cannot use your subscriptions.

The website can submit prompts using your subscription. Pair only a server you trust. Your provider credentials stay on this computer. Set a [daily limit](#limit-your-subscription-prompts) if you want one. Never expose the local bridge port. To stop sharing, turn off automatic pairing, quit the bridge, remove the local `subscriptions.key` and restart the bridge.

See [server setup and troubleshooting](https://github.com/pgetsos/ScriptOrchard/blob/master/OPERATIONS.md#pair-a-computer-for-remote-ai) or open `OPERATIONS.md` in the bundled `source.zip`.

## Remote HTTPS and authentication

Set **appUrl** in `bridge.json` to a trusted HTTPS origin. Keep **ssh** empty for this mode. The URL must point to the root of your server. It takes precedence over the stored local port. An explicit `--port` or SSH target cannot be combined with a URL.

```json
{
  "appUrl": "https://writer.example.org",
  "bridgePort": 3019,
  "openBrowser": true
}
```

Use `--app-url https://writer.example.org --check` for a one-time test with no saved settings. The bridge refuses redirects. Remote HTTP is disabled by default. For a server behind an interactive sign-in page such as Cloudflare Access, use SSH unless your network can reach the app directly over trusted HTTPS. Your browser's existing access cookies do not transfer to the bridge. Leave your access policy in place.

### HTTP on a trusted network

Prefer SSH or HTTPS. Plain HTTP lets anyone on the network path read or change passwords, tokens, writing and responses. Never use it on a public network. The local browser endpoint stays on loopback.

Select **Allow insecure HTTP** in Windows setup, or explicitly enable it for a saved workspace in `bridge.json` and restart the bridge.

```json
{
  "appUrl": "http://192.0.2.10:3017",
  "allowInsecureHttp": true
}
```

Replace the example address with your server. To test a command-line URL use `--app-url http://192.0.2.10:3017 --allow-insecure-http --check`. A command-line URL requires its own opt-in. To disable remote HTTP, remove the setting and use HTTPS or SSH.

### Optional bridge-only server

By default, the server requires the workspace login, including any configured two-step verification. The Desktop Bridge listens on 127.0.0.1 and checks browser origin and host. Only owners can run local subscription tools. SSH additionally requires a trusted key.

For a **dedicated server accessed only through bridges**, set `WRITER_BRIDGE_TOKEN` on the server to a unique random token. For example, generate 32 random bytes with `openssl rand -hex 32`. Restart the server. **This blocks direct browser API access**, including the regular sign-in form, and other API clients without the token. [Access tokens](https://github.com/pgetsos/ScriptOrchard/blob/master/docs/api.md) don’t work on such a server. Leave it unset for mixed browser and bridge access.

Save the same value alone in a private file on the bridge computer. Set `"tokenFile": "C:/Users/author/bridge.key"` or `"tokenFile": "/home/author/.config/orchard/bridge.key"` in your settings. Restrict the file to your OS account. Relative paths resolve beside the launcher. Use a different token per server. Never include a password, provider credential or Docker token. The token is sent as an Authorization header only to the configured API. It does not replace the workspace login. To rotate it, replace it at both ends and restart both processes. Keep settings, private files and local data out of release archives.

### Check provider sign-ins

From the installation folder, run `.\ScriptOrchard-DesktopBridge.cmd --check` on Windows or `./script-orchard-desktop-bridge.sh --check` on Linux. It checks server access and reports both CLI sign-ins without generating text. A missing provider is optional.

- **CLI not found** means the executable could not be located. Install the native CLI or set the executable path below.
- **Sign in required** means you should check `codex login status` or `claude auth status` in your own terminal. Use `codex login` with ChatGPT or `claude auth login` with a Claude subscription.
- **Update needed** means that the installed Codex would offer the model tools, such as commands on your computer. Script Orchard checks this before the first prompt and sends nothing until you update Codex.
- **Connected** means the CLI reported the expected account type. Availability of specific models, credits and quotas is determined by the provider. A failed check can also mean that the CLI is out of date or timed out.

After signing in at the Desktop Bridge address, open **Settings → AI → Recheck**. Codex usage windows appear when available. Claude account limits may require checking the provider directly.

## Optional integrations

- **AI**. Install and sign in to Codex or Claude Code separately. The bridge detects their native executables on PATH. You can set `WRITER_CODEX` or `WRITER_CLAUDE` to the full executable path before launch. If the CLI is installed outside PATH, set `claudePath` or `codexPath` in your own `bridge.json` to an absolute path to the native executable. Check these paths before launching. Only use settings you created yourself. Restart the bridge after installing tools. As owner, open Assistant to check available models. The release includes no credentials, subscription CLI or AI model.
- **Ollama**. An existing local installation defaults to port 11434. Set `ollamaPort` in your settings for a different port.
- **Godot**. Set `godot` to the absolute folder containing `project.godot`. Use forward slashes in Windows paths in JSON. As owner, open Game → Export and confirm the target before syncing.
- **Storage**. Running the launcher with `--check` prints the server-specific private folder under your local app data on Windows or XDG state directory on Linux. It can contain private job data. See [remote subscriptions](#use-subscriptions-from-another-device) for the pairing filenames. See OPERATIONS.md in the included source archive. Do not share that folder or your configuration.

The application is licensed under AGPLv3. See LICENSE, source.zip, runtime/LICENSE and THIRD-PARTY-NOTICES.txt.

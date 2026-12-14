# Running Script Orchard

[Quick start](README.md) · [Writing guide](GUIDE.md)

## Storage and access

The Node server binds to loopback by default. To share a workspace, use HTTPS with a trusted reverse proxy and set `SECURE_COOKIE=true`. Keep the app at the domain root. Allow server-sent events without buffering, requests up to 64 MiB for images and long responses for generation. Set the owner password to a unique random value of at least 16 characters. It is separate from any reverse proxy login.

Use **Settings → Writer accounts** to create individual logins. Assign editor, viewer or no access for each project. Viewers can export accessible projects. Shared Codex entries affect other projects in the same universe. An editor needs rights in all linked projects to change shared content.

**Settings → Two-step sign-in** enrolls an authenticator with a password and a fresh code. Save the single-use recovery codes privately. Enabling or disabling this feature revokes the account's other sessions. **Audit log** shows recent account events and project edits. **Server backups** creates full SQLite snapshots and can restore the open project after a password check. Restore takes a safety copy first and retains accounts, shared Codex entries, current access rules and existing image files. Manual snapshots stay until removed by the administrator. Protect the database and backups as sensitive material.

The server checks the SQLite schema version on startup. It writes a pre-upgrade copy alongside an existing database, applies versioned DDL in a transaction and rolls back a failed migration. Jenkins restores the previous container on failed deployment. For manual database recovery, stop the application, retain the current database, WAL and SHM together, then restore a verified snapshot as writer.sqlite in a clean data directory with the matching application version.

Set `BACKUP_DIR` for daily snapshots. The server checks for a new UTC date at startup and hourly and retains 30 daily files. Keep verified copies on another machine. Protect these files as carefully as the live database. Full database copies can include active sessions, authenticator secrets, writing, chat and queued work. Changing the workspace password invalidates server sessions.

The browser stores preferences locally. Encrypted offline writing is opt-in. Sign out after use and remove offline copies separately when using a shared device.

## Docker release image

When upgrading to 0.7.2, keep your existing Docker volume or Compose project name. The new quick start uses a different volume name. Reuse the current mount to open your existing work. For a Godot project, reinstall the add-on and re-export the story before switching paths.

For a first installation from Docker Hub, follow the [Docker quick start](README.md#install-with-docker). The image includes the server and its source archive. Data lives on a separate volume.

To build from source with Docker Compose on a Unix-like host, run `sh start.sh` from the repository root. Alternatively, run `npm run setup` followed by `docker compose up -d --build writer`. Open [the Compose workspace](http://127.0.0.1:3017) and use the password in `.env`. Stop with `docker compose down`. Keep the named volume and the same Compose project name when updating.

For offline installation, download the Docker tarball and `SHA256SUMS` from the same release. Compare the SHA-256 digest using `Get-FileHash` in PowerShell or `sha256sum` on Linux. For a first installation, create a private `.env` file with `WRITER_PASSWORD=` followed by a randomly generated password of at least 16 characters. Keep this file and the data volume between upgrades.

Run these commands from the download directory. Replace the example version with the one you downloaded.

```sh
docker load -i ScriptOrchard-0.7.2-docker-linux-amd64.tar.gz
docker run -d --name script-orchard --restart unless-stopped --env-file .env -p 127.0.0.1:3017:3000 -v script-orchard-data:/data --read-only --cap-drop=ALL --security-opt=no-new-privileges script-orchard:0.7.2
```

Open [the workspace](http://127.0.0.1:3017). If you are updating, back up the existing database and use the exact same storage mount as before. Check for an existing container or Compose project on the port before creating a new one. The example creates a fresh volume named `script-orchard-data`. Jenkins and Compose deployments have their own storage settings.

## Optional AI

### Local models

The server connects to `OLLAMA_URL` (default `http://127.0.0.1:11434`). Only locally installed writing models appear in the model selector. A separate `all-minilm` model enables semantic search. Search can fall back to keywords. With Compose, start the Ollama service and install your chosen model explicitly.

```sh
docker compose up -d ollama
docker compose exec ollama ollama pull MODEL_TAG
```

Replace `MODEL_TAG` with a local model. Keep the service private. The server and AI provider can see the text sent to them.

### Subscription tools

The default install and server image omit both subscription CLIs. To use Claude Code, install it on the bridge computer and sign in. If you already have the CLI on your PATH, use its own sign-in command. For a separate copy managed within this checkout, run

```sh
npm run claude:install
npm run claude:login
```

For ChatGPT, install Codex separately and sign in with your ChatGPT account. The bridge also accepts the full executable paths in `WRITER_CODEX` and `WRITER_CLAUDE`. After installing a CLI, reconnect the bridge. These optional tools have their own terms and account requirements.

### Portable bridges

See the [bridge setup guide](packaging/BRIDGE.md) for a trusted HTTPS origin, SSH, the optional bridge-only access token and provider diagnostics. Keep `WRITER_BRIDGE_TOKEN` unset for normal web access. Setting it requires every API request to present the same token, including sign-in requests. Use only on a dedicated bridge-only server.


[Windows and Linux packages](packaging/BRIDGE.md) include their own runtime. Their settings live beside the extracted launcher. Work queues and paired relay files live in a per-server data directory shown at startup. The optional tray below runs from a Windows checkout.

### Windows tray

Build the app on your computer, then run one of the following from the checkout.

```powershell
# Local Node server
.\ScriptOrchard-DesktopBridge.ps1 -WriterPort 3000

# Or a remote server reachable through a trusted SSH host
.\ScriptOrchard-DesktopBridge.ps1 -Staging user@server -WriterPort 3017
```

Open [the bridge](http://127.0.0.1:3019) on that machine. The remote option forwards the server to local port 3018. Configure SSH keys and verify the host before connecting. The tray supports `-AutoStart`, `-RemoveAutoStart` and `-OllamaPort`. The bridge does not start the server or install models.

For subscription tools, sign in with the appropriate CLI on your computer. The Windows tray provides sign-in actions. The owner can check the available models from Assistant. Access depends on provider terms, login state and usage limits. Keep the loopback bridge private, use only a trusted server and review any provider settings for paid overages.

### Optional desktop relay

For the owner to reach local inference through a remote workspace, enable `DESKTOP_COMPUTE=1` on that server. Transfer its generated `compute.key` from the data directory to `private/compute.key` on your computer over a trusted connection. Restart the bridge using the SSH option. The relay handles Ollama generation and semantic search. Subscription tools remain on the loopback bridge. Never commit the pairing file.

The paired bridge copies the latest daily backup over SSH and verifies SQLite integrity. Its source is the tray SSH destination and the default remote directory is `script-orchard/backups` relative to the remote home. Set `SCRIPT_ORCHARD_BACKUP_PATH` to change it. Copies are retained under `private/staging-backups`.

For a Linux host using a direct reverse tunnel instead of the relay, run `sh start.sh desktop` on the host and `.\connect-desktop.ps1 -Staging user@server` on your computer. This alternative requires Ollama, SSH and host networking. Do not start both tunnel modes on port 3018.

## Optional Jenkins deployment

Configure one Pipeline from SCM job for `*/staging`. Use the repository's `Jenkinsfile` and run the job once to start five-minute polling. Jenkins builds and smoke-tests the Docker image before deploying it. To deploy a change from `master`, merge it into `staging` and push that branch.

Restrict writes to `staging` to trusted maintainers. Use a dedicated, trusted Docker host. Never give deployment credentials or a Docker socket to untrusted pull request builds.

The deployment stage targets a managed container named `script-orchard-staging`. On first deployment, set `SCRIPT_ORCHARD_ROOT` to a prepared absolute host directory containing `runtime.env`, `data/writer.sqlite` and `backups/`. The runtime file contains the workspace password. Ensure UID 1000 can read it and write the two storage directories. For a new installation, use Compose first or supply an initialized SQLite database. Set `SCRIPT_ORCHARD_LAN_IP` only if a separate IPv4 bind is needed. The default is loopback on port 3017. Existing managed deployments retain their volume path and LAN bind. Set the address to `off` to clear the LAN bind. The deployment script restarts the previous container on failed health checks.

## Optional bridge updates

For the portable Windows and Linux launchers, see [tray and updates](packaging/BRIDGE.md#tray-and-updates). Public release checks need no GitHub login. The following settings apply only to the separate legacy Windows tray run from a source checkout.

Check `git remote get-url origin` and verify the repository and all contributors are trusted to run code on your computer. Pin the verified URL in the local checkout with `git config --local script-orchard.trustedRemote YOUR_VERIFIED_URL`. Avoid URLs with embedded credentials.

The Windows tray offers **Automatic updates from deployed master** for the staging connection. Enable it only if you trust every contributor with execution on your desktop. Every 15 minutes it checks that the SSH-forwarded deployment and GitHub `master` point to the same commit. Changes unique to `staging` do not update this bridge. It builds and tests a fast-forward release in `private/releases` before restarting the worker. Disabling updates returns to this checkout. See `private/update-error.log` if a check fails. The tray launcher itself is updated with the checkout.

## Serving source

After a build, authenticated users can download `/api/source`. This route serves `release/source.zip` from the web server. The optional bridge forwards the request to that server. Keep the bridge and server on the same release. The license text is available at `/license.txt` and the Godot license at `/godot-license.txt`. A reverse proxy must leave authentication and cache controls in place for API downloads.

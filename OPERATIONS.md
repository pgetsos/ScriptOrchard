# Running Script Orchard

[Quick start](README.md) · [Writing guide](GUIDE.md)

## Storage and access

The Node server binds to loopback by default. To share a workspace, use HTTPS with a trusted reverse proxy and set `SECURE_COOKIE=true`. Keep the app at the domain root. Allow server-sent events without buffering, requests up to 64 MiB for images and long responses for generation. Set the owner password to a unique random value of at least 16 characters. It is separate from any reverse proxy login.

Use **Settings → Writer accounts** to create individual logins. Assign editor, viewer or no access for each project. Viewers can export accessible projects. Shared Codex entries affect other projects in the same universe. An editor needs rights in all linked projects to change shared content.

**Settings → Two-step sign-in** enrolls an authenticator with a password and a fresh code. Save the single-use recovery codes privately. Enabling or disabling this feature revokes the account's other sessions. **Audit log** shows recent account events and project edits. **Server backups** creates full SQLite snapshots and can restore the open project after a password check. Restore takes a safety copy first and retains accounts, shared Codex entries, current access rules and existing image files. Manual snapshots stay until removed by the administrator. Protect the database and backups as sensitive material.

The server checks the SQLite schema version on startup. It writes a pre-upgrade copy alongside an existing database, applies versioned DDL in a transaction and rolls back a failed migration. Jenkins restores the previous container on failed deployment. For manual database recovery, stop the application, retain the current database, WAL and SHM together, then restore a verified snapshot as writer.sqlite in a clean data directory with the matching application version.

Set `BACKUP_DIR` for daily snapshots. The server checks for a new UTC date at startup and hourly and retains 30 daily files. Keep verified copies on another machine. Protect these files as carefully as the live database. Full database copies can include active sessions, authenticator secrets, writing, chat and queued work. Changing the workspace password invalidates server sessions.

The browser stores preferences locally. Encrypted offline writing is opt-in. Sign out after use and remove offline copies separately when using a shared device.

## Mobile installation

Open the site over HTTPS on a phone. Keep `/manifest.webmanifest`, `/sw.js`, the icons and `/assets/` on the same origin as the workspace. Check that the signed-in browser receives the manifest and worker files, rather than an HTML sign-in page. A plain HTTP LAN address does not enable service workers. Use HTTPS for a server configured with secure cookies.

The installed app handles Android text shares through a service worker POST to `/share`. The user reviews the capture before saving. Avoid logging request bodies. Installation caches the app shell. [Encrypted offline drafts](GUIDE.md#offline-drafts) require a separate opt-in. The LAN address, public domain and loopback bridge each have separate browser storage and sessions.

## Docker release image

For a first installation from Docker Hub, follow the [Docker quick start](README.md#install-with-docker). The image includes the server and its source archive. Data lives on a separate volume.

To build from source with Docker Compose on a Unix-like host, run `sh start.sh` from the repository root. Alternatively, run `npm run setup` followed by `docker compose up -d --build writer`. Open [the Compose workspace](http://127.0.0.1:3017) and use the password in `.env`. Stop with `docker compose down`. Keep the named volume and the same Compose project name when updating.

For offline installation, download the Docker tarball and `SHA256SUMS` from the same release. Compare the SHA-256 digest using `Get-FileHash` in PowerShell or `sha256sum` on Linux. For a first installation, create a private `.env` file with `WRITER_PASSWORD=` followed by a randomly generated password of at least 16 characters. Keep this file and the data volume between upgrades.

Run these commands from the download directory. Replace the example version with the one you downloaded.

```sh
docker load -i ScriptOrchard-0.9.0-docker-linux-amd64.tar.gz
docker run -d --name script-orchard --restart unless-stopped --env-file .env -p 127.0.0.1:3017:3000 -v script-orchard-data:/data --read-only --cap-drop=ALL --security-opt=no-new-privileges script-orchard:0.9.0
```

Open [the workspace](http://127.0.0.1:3017). Check for an existing container or Compose project on the port before creating a new one. The example creates a fresh volume named `script-orchard-data`. Jenkins and Compose deployments have their own storage settings.

## Optional AI

### Local models

The server connects to `OLLAMA_URL` (default `http://127.0.0.1:11434`). The server lists installed writing models alongside any models provided by a paired computer for the owner. A separate `all-minilm` model enables semantic search. Search can fall back to keywords. With Compose, start the Ollama service and install your chosen model explicitly.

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

### Desktop Bridge

See the [bridge setup guide](packaging/BRIDGE.md) for a trusted HTTPS origin, SSH, the optional bridge-only access token and provider diagnostics. Keep `WRITER_BRIDGE_TOKEN` unset for normal web access. Setting it requires every API request to present the same token, including sign-in requests. Use only on a dedicated bridge-only server.

The per-user Windows installer and the portable Windows and Linux packages include their own runtime. Settings live beside the extracted launcher. Run the launcher with `--check` to find the data directory for your server. See [tray and updates](packaging/BRIDGE.md#tray-and-updates) for automatic updates. [Remote HTTP](packaging/BRIDGE.md#http-on-a-trusted-network) is an explicit opt-in and exposes credentials and writing in transit.

### Pair a computer for remote AI

Use this when the owner wants to run ChatGPT or Claude from the server website, a phone or another computer. For use only at the bridge address, [install the bridge](packaging/BRIDGE.md) and sign in to your provider locally. No pairing file is needed in that case.

#### 1. Enable the server

Use Script Orchard 0.8.1 or later on both ends. Configure **one** trusted computer for this server. Keep `WRITER_BRIDGE_TOKEN` unset for ordinary website access. Set `DESKTOP_COMPUTE=1` on the server.

- With the [README Compose example](README.md#option-1--docker-compose), add the setting to the service’s `.env` file. With the source checkout’s `compose.yaml`, add `DESKTOP_COMPUTE: "1"` under `services.writer.environment`. Run `docker compose up -d writer` to recreate the service with its existing volume.
- With Docker CLI, include the setting in the container environment when recreating the container. Keep the existing data volume.
- With Node, add the setting to `.env` and restart the server.

The server creates `compute.key` in its data directory, normally `/data/compute.key` in Docker or `data/compute.key` in a source checkout. Keep the file private. The server and anyone controlling it can submit work to your paired computer.

#### 2. Configure the computer

1. Install the provider CLI and sign in on the computer that will run it. Choose **SSH** in [Desktop Bridge](packaging/BRIDGE.md#choose-a-server). Use the trusted SSH alias and the workspace port on that host, typically 3017 for Docker. Leave `appUrl` empty.
2. For Docker, open the tray workspace as owner and choose **Settings → Connect AI → Pair subscriptions**. The SSH user must already have Docker access. The bridge checks for one container publishing the configured port on IPv4 loopback or all IPv4 interfaces. It verifies the credential through the SSH tunnel before creating the file. Skip to step 3 below once paired.
3. For unattended pairing, optionally set `"autoPairSubscriptions": true` in the trusted SSH workspace’s `bridge.json`. This authorizes subscription access on startup whenever the local subscription key is missing. Leave it off for manual control. A rejected or malformed key requires manual review.

**Manual fallback for source installations, older builds and restricted SSH accounts**

1. Quit the tray before running a separate check. In the installation folder run `.\ScriptOrchard-DesktopBridge.cmd --check` on Windows or `./script-orchard-desktop-bridge.sh --check` on Linux. SSH needs local port 3018 free. **Local data folder** already points to the server-specific `private` directory.
2. Transfer the key over SSH into that exact folder. Choose its **local filename** below. On Windows, packaged tools may redirect AppData writes. Use the bridge pairing button or a normal terminal in your desktop account. Do not put the key beside the launcher or in the repository.

| Local filename | What the bridge enables |
| --- | --- |
| `subscriptions.key` | Owner requests to signed-in Codex and Claude Code. No Ollama or backup helper required. |
| `compute.key` | Local Ollama, semantic search and the SSH backup helper. |
| Both files | Both features. Use two copies of the same server key. |

For a Compose server, run the following in the Compose directory on the SSH host. This creates a private transfer copy in your home directory without printing the key.

```sh
(umask 077 && set -C && docker compose exec -T writer cat /data/compute.key > "$HOME/orchard-pairing.key")
```

On the bridge computer, change into the **Local data folder** printed above. Replace `writer-host` with your SSH alias. Check for an existing pairing before copying.

```sh
scp writer-host:orchard-pairing.key subscriptions.key
```

Remove the temporary transfer copy from the host after pairing. Leave the original server key in place. Start the bridge and keep the computer awake. The bridge polls through the SSH tunnel. Do not forward the bridge’s browser port to the network.

#### 3. Check the connection

Open the regular server website as owner. In **Settings → Connect AI → Recheck**, look for **Paired computer via SSH**. Choose **Assistant → Refresh models** and [test a short prompt](GUIDE.md#ai-and-subscriptions). Your provider credentials stay on the paired computer. The server handles prompts, responses and website queues. Provider usage limits apply.

| Symptom | Check |
| --- | --- |
| Local bridge works, website has no subscription models | Confirm the owner login, SSH mode, server setting and `subscriptions.key` location. Restart the bridge after changing files. A direct HTTPS or HTTP bridge connection cannot run the relay. |
| Models disappeared after sleep or a network change | Wake the computer and check the SSH connection. Choose **Restart bridge**, then refresh models on the website. |
| Provider is connected but generation fails | Check CLI sign-in, model access and plan limits. Allow long requests and streamed responses through the reverse proxy. |
| A queued result seems missing | Check the queue at the address where you submitted the job. The bridge and website keep separate queues. |

To disable one mode, turn off automatic pairing, remove its local pairing file and restart the bridge. To revoke a compromised key, stop the server, remove its `compute.key`, restart with the relay enabled and pair again. Both filenames use the same secret.

#### Optional local inference and backup

Only the local `compute.key` mode runs the SSH backup helper. It copies the latest daily backup and verifies SQLite integrity. Its source is the tray SSH destination and the default remote directory is `script-orchard/backups` relative to the remote home. Set `SCRIPT_ORCHARD_BACKUP_PATH` to change it. Copies are retained under `private/staging-backups`.

For a Linux host using a direct reverse tunnel instead of the relay, run `sh start.sh desktop` on the host and `.\connect-desktop.ps1 -Staging user@server` on your computer. This alternative requires Ollama, SSH and host networking. Do not start both tunnel modes on port 3018.

## Optional Jenkins deployment

Configure one Pipeline from SCM job for `*/staging`. Use the repository's `Jenkinsfile` and run the job once to start five-minute polling. Jenkins builds and smoke-tests the Docker image before deploying it. To deploy a change from `master`, merge it into `staging` and push that branch.

The deployment stage targets a managed container named `script-orchard-staging`. On first deployment, set `SCRIPT_ORCHARD_ROOT` to a prepared absolute host directory containing `runtime.env`, `data/writer.sqlite` and `backups/`. The runtime file contains the workspace password. Ensure UID 1000 can read it and write the two storage directories. For a new installation, use Compose first or supply an initialized SQLite database. Set `SCRIPT_ORCHARD_LAN_IP` only if a separate IPv4 bind is needed. The default is loopback on port 3017. Existing managed deployments retain their volume path and LAN bind. Set the address to `off` to clear the LAN bind. The deployment script restarts the previous container on failed health checks.

## Serving source

After a build, authenticated users can download `/api/source`. This route serves `release/source.zip` from the web server. The optional bridge forwards the request to that server. Keep the bridge and server on the same release. The license text is available at `/license.txt` and the Godot license at `/godot-license.txt`. A reverse proxy must leave authentication and cache controls in place for API downloads.

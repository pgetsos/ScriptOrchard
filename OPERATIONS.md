# Running Script Orchard

[Quick start](README.md) · [Writing guide](GUIDE.md)

## Storage and access

The Node server binds to loopback by default. To share a workspace, use HTTPS with a trusted reverse proxy and set `SECURE_COOKIE=true`. Keep the app at the domain root. Allow server-sent events without buffering, requests up to 64 MiB for images and long responses for generation. Set `TRUST_PROXY` to the proxy address (for example `loopback`) or the number of proxy hops, so sign-in rate limits and logs see the client address. Leave it unset when browsers connect directly. Set the owner password to a unique random value of at least 16 characters. It is separate from any reverse proxy login.

Project revisions are stored compressed. Recordings, portraits and images live once per project in the `media` table and revisions refer to them, so autosaves stay small and only send what changed. Automatic revisions are thinned by age: the newest 50 are kept, then one per hour for a week and one per day for 90 days. Named snapshots, imports, restores and the revision before each import or restore are kept. The first start after upgrading compresses stored revisions and moves embedded recordings into `media` once. Large workspaces can take several minutes. Backup downloads embed media again so they restore on any server.

Use **Settings → Workspace → Writer accounts** to create individual logins. Assign editor, viewer or no access for each project. **Reset password** sets a new password for a writer, keeps their project access and two-step sign-in, and signs them out everywhere. Writers change their own password in **Settings → Account → Password and devices**, which also offers **Sign out other devices**. A password change signs out the writer's other sessions. The owner password is `WRITER_PASSWORD` in `.env` or the container environment. Change it there and restart. This signs out every session. Viewers can export accessible projects. Shared Codex entries affect other projects in the same universe. An editor needs rights in all linked projects to change shared content.

**Settings → Account → Two-step sign-in** enrolls an authenticator with a password and a fresh code. Save the single-use recovery codes privately. Enabling or disabling this feature revokes the account's other sessions. Five wrong authenticator codes in a row lock codes for that account for 15 minutes. The lock doubles with every further five, up to a day, and is recorded in the audit log. Recovery codes keep working and lift the lock, as does **Reset password** for a writer.

**Settings → Workspace → Audit log** lists sign-ins, account and backup events, and project edits. Use **Show** to see only one kind and **Show older entries** to go further back. A writer's autosaves share one entry an hour, which names the revisions and parts they changed.

**Server backups** (**Settings → Workspace**) creates full SQLite snapshots and can restore the open project after a password check. Deleting a project from **Projects** writes a `writer-manual-*.sqlite` snapshot first; recover a deleted project by restoring that file as described below. Restore takes a safety copy first and retains accounts, shared Codex entries, current access rules and existing image files. The server keeps the newest 20 manual, pre-restore and pre-delete copies. **Delete** removes a copy after the owner password check. Protect the database and backups as sensitive material.

The server brings the database to its release's schema version on startup. An older release refuses a database with a newer version. Before the first change the server saves one verified copy next to the database, named `writer.sqlite.v` followed by the old version and the time, such as `writer.sqlite.v1-1797580800000.sqlite`. Keep that file in place until startup succeeds and Jenkins confirms the new container is healthy. Both migration retries and automatic rollback verify the original copy’s SHA-256 checksum. If it is missing or changed, Jenkins leaves the previous container stopped and the live database in place. Restore the original copy under its original filename before retrying.

The server applies schema changes in a transaction and rolls them back on failure. Revision compression commits in batches and continues where it stopped. To return to an older release, stop the server and run `node server/database.ts restore VERSION TIME` with the two numbers from the copy's name. It puts the copy back and keeps the upgraded database beside it as `writer.sqlite.failed-*.sqlite`, with any edits made since. Tabs that were open with those edits ask the writer to compare both versions before they save again. Delete these files once you no longer need them. For manual database recovery, stop the application, retain the current database, WAL and SHM together, then restore a verified snapshot as writer.sqlite in a clean data directory with the matching application version.

Daily snapshots are on by default. They are written to `BACKUP_DIR`, or to `backups` in the data directory when it is unset. The server checks for a new UTC date at startup and hourly, verifies each copy and keeps the newest `BACKUP_KEEP` daily files (default 14). Set `BACKUP_SCHEDULE=off` to disable them. Manual copies use the same folder. The source `compose.yaml` mounts a separate `backups` volume at `/backups`. A copy on the data volume disappears with it, for example after `docker compose down -v`, a removed volume or a damaged disk. Earlier releases kept manual copies in `/data/backups` when `BACKUP_DIR` was unset. Move any you still need into the new volume. Keep verified copies on another machine. Protect these files as carefully as the live database. Full database copies can include active sessions, authenticator secrets, writing, chat and queued work. Changing the workspace password invalidates server sessions.

The browser stores preferences locally. Encrypted offline writing is opt-in. Sign out after use and remove offline copies separately when using a shared device.

### Logs, caching and shutdown

The server writes one JSON object per line. Information goes to standard output. Warnings and errors go to standard error. Every response carries an `X-Request-Id` header, and server errors show the same reference to the writer. Look it up in the logs with `docker compose logs writer | grep REFERENCE`. Set `LOG_LEVEL=debug` to log every request or `warn` for less output. Logs include user names, client addresses, paths, status codes and error details. They never include passwords, cookies, keys, prompts or manuscript text. Failed sign-ins are warnings and also appear in **Audit log**.

Hashed files under `/assets/` are cached for a year. HTML, `sw.js` and API responses are never stored. Images from `/api/media/` are cached privately in the browser. Responses are compressed, except live update streams and streamed AI replies. A reverse proxy should keep these headers and must not buffer `text/event-stream` or `application/x-ndjson` responses.

On `SIGTERM` or `SIGINT` the server stops accepting connections, ends live update streams, aborts running AI requests and returns an interrupted Workshop job to the queue. It waits up to five seconds for open requests, folds the SQLite write-ahead log into the database, closes it and exits. It exits within 10 seconds in any case. Run the container with `--init` or Compose `init: true`, and give `docker stop` at least 10 seconds.

## Mobile installation

Open the site over HTTPS on a phone. Keep `/manifest.webmanifest`, `/sw.js`, the icons and `/assets/` on the same origin as the workspace. Check that the signed-in browser receives the manifest and worker files, rather than an HTML sign-in page. A plain HTTP LAN address does not enable service workers. Use HTTPS for a server configured with secure cookies.

The installed app handles Android text shares through a service worker POST to `/share`. The user reviews the capture before saving. Avoid logging request bodies. Installation caches the app shell. [Encrypted offline drafts](GUIDE.md#offline-drafts) require a separate opt-in. The LAN address, public domain and loopback bridge each have separate browser storage and sessions.

## Docker release image

For a first installation from Docker Hub, follow the [Docker quick start](README.md#install-with-docker). The image includes the server and its source archive. Data lives on a separate volume.

To build from source with Docker Compose on a Unix-like host, run `sh start.sh` from the repository root. Alternatively, run `npm run setup` followed by `docker compose up -d --build writer`. Open [the Compose workspace](http://127.0.0.1:3017) and use the password in `.env`. Stop with `docker compose down`. Keep the named volume and the same Compose project name when updating.

For offline installation, download the Docker tarball and `SHA256SUMS` from the same release. Compare the SHA-256 digest using `Get-FileHash` in PowerShell or `sha256sum` on Linux. For a first installation, create a private `.env` file with `WRITER_PASSWORD=` followed by a randomly generated password of at least 16 characters. Keep this file and the data volume between upgrades.

Run these commands from the download directory. Replace the example version with the one you downloaded.

```sh
docker load -i ScriptOrchard-0.10.0-docker-linux-amd64.tar.gz
docker run -d --init --name script-orchard --restart unless-stopped --env-file .env -p 127.0.0.1:3017:3000 -v script-orchard-data:/data --read-only --cap-drop=ALL --security-opt=no-new-privileges script-orchard:0.10.0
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

### OpenAI-compatible endpoints

Script Orchard can also use any server that offers the OpenAI chat completions API, such as LM Studio, llama.cpp, vLLM, OpenRouter or a hosted provider. Its models appear as `API · name` in the model pickers, the Assistant and the Workshop queue. Semantic search and automatic summaries and checks keep using Ollama.

Configure it in one of two ways.

- **In the app.** As owner, open **Settings → Connect AI → Use an OpenAI-compatible API**. Enter the base URL, an optional API key and an optional comma-separated list of allowed models, then choose **Test connection**. The server stores the key encrypted with a key derived from `WRITER_PASSWORD` and never sends it back to a browser. After a change of `WRITER_PASSWORD`, enter the key again. Changing the address to another host removes the saved key.
- **In the environment.** Set `OPENAI_BASE_URL`, `OPENAI_API_KEY` and optionally `OPENAI_MODELS` (comma separated). These override the app settings. `OPENAI_MAX_TOKENS` limits reply length and `OPENAI_TIMEOUT_MS` changes the 10-minute request limit.

Include the API path in the base URL, for example `http://127.0.0.1:1234/v1` for LM Studio, `http://127.0.0.1:8080/v1` for llama.cpp, `http://127.0.0.1:8000/v1` for vLLM or `https://openrouter.ai/api/v1`. An address without a path gets `/v1`. In Docker, `127.0.0.1` is the container itself. Use the host's address or `host.docker.internal` with a matching `extra_hosts` entry. The server lists models from `GET {base}/models` and streams replies from `POST {base}/chat/completions`. With an allowlist, only those models are offered and accepted. Without a model list endpoint, the allowlist is used as is.

Only the owner can use these models unless **Allow editors to use these models** is on. Viewers never can. Hosted providers receive the selected context and may charge per request. Errors show the endpoint's HTTP status and message.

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
2. For Docker, open the tray workspace as owner and choose **Settings → AI → Pair subscriptions**. The SSH user must already have Docker access. The bridge checks for one container publishing the configured port on IPv4 loopback or all IPv4 interfaces. It verifies the credential through the SSH tunnel before creating the file. Skip to step 3 below once paired.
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

Open the regular server website as owner. In **Settings → AI → Recheck**, look for **Paired computer via SSH**. Choose **Assistant → Refresh models** and [test a short prompt](GUIDE.md#ai-and-subscriptions). Your provider credentials stay on the paired computer. The server handles prompts, responses and website queues. Provider usage limits apply.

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

The deployment stage targets a managed container named `script-orchard-staging`. On first deployment, set `SCRIPT_ORCHARD_ROOT` to a prepared absolute host directory containing `runtime.env`, `data/writer.sqlite` and `backups/`. The runtime file contains the workspace password. Ensure UID 1000 can read it and write the two storage directories. For a new installation, use Compose first or supply an initialized SQLite database. Set `SCRIPT_ORCHARD_LAN_IP` only if a separate IPv4 bind is needed. The default is loopback on port 3017. Existing managed deployments retain their volume path and LAN bind. Set the address to `off` to clear the LAN bind. The deployment script stops the previous container and upgrades the database before it starts the new one. If the upgrade or the health checks fail, or Jenkins aborts the run, it restores the copy from before the upgrade and restarts the previous container. If the host goes down during a deployment, the workspace stays offline until you run the job again. The next run continues from there and can still go back to the previous release.

## Serving source

After a build, authenticated users can download `/api/source`. This route serves `release/source.zip` from the web server. The optional bridge forwards the request to that server. Keep the bridge and server on the same release. The license text is available at `/license.txt` and the Godot license at `/godot-license.txt`. A reverse proxy must leave authentication and cache controls in place for API downloads.

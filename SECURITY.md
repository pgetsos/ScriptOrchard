# Security and privacy

See the [Privacy policy](PRIVACY.md) for data handling and the [Code signing policy](CODE_SIGNING.md) for release verification.

Script Orchard is intended for a trusted group of writers. Use an individual login per writer, restrict project access and keep the owner password and authenticator recovery codes private. Check [operations](OPERATIONS.md) for backup and network configuration.

## Report privately

Use the repository's private vulnerability reporting option when available. Otherwise, contact the maintainer privately through the hosting service. If no private channel is listed, open a minimal issue asking for one without describing the vulnerability.

Include the app version, platform, impact and reproduction steps using an empty project and invented text. Omit real manuscripts, prompts, cookies, passwords, recovery codes, pairing keys and database files. Do not attach full logs or screenshots that expose account details.

## Data handling

- Workspace databases, snapshots, shared drafts, generated exports and AI job results can contain private text. Restrict access to their directories.
- Keep the Desktop Bridge on loopback. Use SSH or HTTPS for the upstream connection. Enabling `allowInsecureHttp` exposes passwords, session cookies, tokens and project data to interception and modification. Sign in to provider tools on the machine that runs them. Only use a server and update source you trust.
- Review selected context and provider settings before submitting writing. Automated jobs can continue while the browser is closed.
- Server logs are JSON lines with account names, client addresses, paths and error details. They exclude passwords, cookies, API keys, prompts and writing. Keep them private anyway.
- An API key for an [OpenAI-compatible endpoint](OPERATIONS.md#openai-compatible-endpoints) stays on the server. Keys saved in the app are encrypted with a key derived from `WRITER_PASSWORD`. Only the owner can change the endpoint or share its models with editors.
- The web app stores preferences in the browser. Enable encrypted offline drafts only on a trusted device. Signing out cannot recall files already downloaded.

## Subscription pairing and private writing

- A workspace login, the optional `WRITER_BRIDGE_TOKEN` and the SSH pairing key serve different purposes. For ordinary website access, leave the bridge-only token unset. Never put provider credentials or the pairing key in the browser, a URL or a public issue.
- [SSH pairing](OPERATIONS.md#pair-a-computer-for-remote-ai) lets the trusted workspace server submit requests using the signed-in computer’s subscriptions. Only the workspace owner can invoke these tools through the app. A compromised server can still submit work. Keep the bridge on loopback and protect the server, the owner account and the SSH login.
- The server’s `compute.key` and the computer’s `subscriptions.key` contain the same secret. The local filename selects the feature. If the key leaks, rotate it on the server and replace every paired copy. Removing a local file and restarting the bridge disconnects that mode on that computer only.
- Provider credentials stay on the computer running the CLI. Instructions and context go to the server and chosen provider. Review the [prompt preview](GUIDE.md#ai-and-subscriptions) before sharing sensitive material. A scope of **None** can still include the project title, always-included entries and chat history.
- Protect both Workshop queues and their backups. The bridge keeps its own queue in its private data folder. Requests queued through the website are stored in the workspace database. Clearing one queue leaves the other intact.
- Use HTTPS for mobile installation and sharing. Review shared text and the destination project before saving. On a shared device, sync pending edits and use **Remove offline copy** before signing out. Each browser and site address keeps its own copy.

## Deployment checks

- Confirm anonymous requests for the workspace backup and application source require sign-in. Test role changes with separate disposable owner, editor and viewer accounts.
- Confirm signed-out requests to `/api/providers` and `/api/models` require authentication. Check that editors cannot discover or use the owner’s paired subscription models and that disconnecting the bridge removes them from the website after the heartbeat expires.
- Check that the source download matches the reviewed release. Include only reproducible build inputs. Keep secrets in the runtime environment or a private volume.
- Exercise backup restoration on a disposable instance and confirm that backups remain outside the web root.
- Check the installed dependency tree with `npm audit`. For the optional CLI, also run `npm audit --prefix integrations/claude`.
- Arrange a separate review before opening a hosted service to untrusted users. Include account separation, offline data handling, provider permissions, imports and bridge updates.

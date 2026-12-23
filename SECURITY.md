# Security and privacy

See the [Privacy policy](PRIVACY.md) for data handling and the [Code signing policy](CODE_SIGNING.md) for release verification.

Script Orchard is intended for a trusted group of writers. Use an individual login per writer, give each person the [role](GUIDE.md#work-with-other-people) they need and keep the owner password and authenticator recovery codes private. Check [operations](OPERATIONS.md) for backup and network configuration.

## Report privately

Use the repository's private vulnerability reporting option when available. Otherwise, contact the maintainer privately through the hosting service. If no private channel is listed, open a minimal issue asking for one without describing the vulnerability.

Include the app version, platform, impact and reproduction steps using an empty project and invented text. Omit real manuscripts, prompts, cookies, passwords, recovery codes, pairing keys and database files. Do not attach full logs or screenshots that expose account details.

## Data handling

- Workspace databases, snapshots, shared drafts, generated exports and AI job results can contain private text. Restrict access to their directories.
- Keep the Desktop Bridge on loopback. Use SSH or HTTPS for the upstream connection. Enabling `allowInsecureHttp` exposes passwords, session cookies, tokens and project data to interception and modification. Sign in to provider tools on the machine that runs them. Only use a server and update source you trust.
- Review selected context and provider settings before submitting writing. Automated jobs can continue while the browser is closed.
- Server logs are JSON lines with account names, client addresses, paths and error details. They exclude passwords, cookies, API keys, prompts and writing. Keep them private anyway.
- An API key for an [OpenAI-compatible endpoint](OPERATIONS.md#openai-compatible-endpoints) stays on the server. Only the owner can change the endpoint or share its models with editors.
- Authenticator secrets, saved AI keys, storage secrets, passphrases, webhook addresses and signing secrets are encrypted with `secret.key` in the data directory and never sent back after saving. Backups hold a copy of that key locked with `WRITER_PASSWORD`, so protect both. Backups and pre-upgrade copies from 0.12.0 or earlier contain unencrypted authenticator secrets. Delete them when you no longer need them.
- The web app stores preferences in the browser. Enable encrypted offline drafts only on a trusted device. Signing out cannot recall files already downloaded.

## People and access

- Readers receive only the text they are meant to read: the manuscript, the world and the playable game. Drafts, notes, tracked changes, chats, snippets, prompts, goals and history stay with the people who write. Commenters also receive open comments.
- Only the owner appoints co-owners and decides whether they manage people.
- Reader and invitation links hold 256 random bits. The server stores a hash and shows a link once. Anyone who has the link can use it, so add a passcode for sensitive work and end links you no longer need.
- Live connections end at once when someone is signed out, removed or given another role. Unused devices are signed out after 14 days.
- Over HTTPS the session cookie is bound to the site. Repeated wrong passwords slow down sign-in for that account without locking it.
- The server signs editors’ comments and tracked changes with their account name.
- Access tokens are stored as fingerprints and checked against their owner’s role at every use. They can’t make tokens, change accounts or reach other projects. They end when that person is removed, may no longer write or gets a new password from the workspace owner. A password that people change themselves doesn’t end their tokens.
- Webhooks, off-site storage and release checks follow no redirects. Private addresses need the owner’s permission, and link-local and other special addresses are always refused.

## Subscription pairing and private writing

- A workspace login, the optional `WRITER_BRIDGE_TOKEN` and the SSH pairing key serve different purposes. For ordinary website access, leave the bridge-only token unset. Never put provider credentials or the pairing key in the browser, a URL or a public issue.
- [SSH pairing](OPERATIONS.md#pair-a-computer-for-remote-ai) lets the trusted workspace server submit requests using the signed-in computer’s subscriptions. Only the workspace owner can invoke these tools through the app. A compromised server can still submit work. Keep the bridge on loopback and protect the server, the owner account and the SSH login.
- The server’s `compute.key` and the computer’s `subscriptions.key` contain the same secret. The local filename selects the feature. If the key leaks, rotate it on the server and replace every paired copy. Removing a local file and restarting the bridge disconnects that mode on that computer only.
- The bridge counts subscription prompts and can [limit or pause them](packaging/BRIDGE.md#limit-your-subscription-prompts). Before the first ChatGPT request it checks on this computer that the installed Codex offers the model no tools, and refuses it otherwise. A global `AGENTS.md` in the Codex folder is still read.
- Provider credentials stay on the computer running the CLI. Instructions and context go to the server and chosen provider. Review the [prompt preview](GUIDE.md#ai-and-subscriptions) before sharing sensitive material. A scope of **None** can still include the project title, always-included entries and chat history.
- Protect both Workshop queues and their backups. The bridge keeps its own queue in its private data folder. Requests queued through the website are stored in the workspace database. Clearing one queue leaves the other intact.
- Use HTTPS for mobile installation and sharing. Review shared text and the destination project before saving. On a shared device, sync pending edits and use **Remove offline copy** before signing out. Each browser and site address keeps its own copy.

## Deployment checks

- Confirm anonymous requests for the workspace backup and application source require sign-in. Test role changes with separate disposable owner, co-owner, editor, commenter and viewer accounts, and open a reader link in a private window.
- Confirm signed-out requests to `/api/providers` and `/api/models` require authentication. Check that editors cannot discover or use the owner’s paired subscription models and that disconnecting the bridge removes them from the website after the heartbeat expires.
- Check where a release file was built with `gh attestation verify FILE --repo pgetsos/ScriptOrchard`. This works for releases after 0.12.0.
- Check that the source download matches the reviewed release. Include only reproducible build inputs. Keep secrets in the runtime environment or a private volume.
- Exercise backup restoration on a disposable instance and confirm that backups remain outside the web root.
- Check the installed dependency tree with `npm audit`. For the optional CLI, also run `npm audit --prefix integrations/claude`.
- Arrange a separate review before opening a hosted service to untrusted users. Include account separation, offline data handling, provider permissions, imports and bridge updates.

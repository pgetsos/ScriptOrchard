# Security and privacy

Script Orchard is intended for a trusted group of writers. Use an individual login per writer, restrict project access and keep the owner password and authenticator recovery codes private. Check [operations](OPERATIONS.md) for backup and network configuration.

## Report privately

Use the repository's private vulnerability reporting option when available. Otherwise, contact the maintainer privately through the hosting service. If no private channel is listed, open a minimal issue asking for one without describing the vulnerability.

Include the app version, platform, impact and reproduction steps using an empty project and invented text. Omit real manuscripts, prompts, cookies, passwords, recovery codes, pairing keys and database files. Do not attach full logs or screenshots that expose account details.

## Data handling

- Workspace databases, snapshots, shared drafts, generated exports and AI job results can contain private text. Restrict access to their directories.
- Keep the Desktop Bridge on loopback. Use SSH or HTTPS for the upstream connection. Enabling `allowInsecureHttp` exposes passwords, session cookies, tokens and project data to interception and modification. Sign in to provider tools on the machine that runs them. Only use a server and update source you trust.
- Review selected context and provider settings before submitting writing. Automated jobs can continue while the browser is closed.
- The web app stores preferences in the browser. Enable encrypted offline drafts only on a trusted device. Signing out cannot recall files already downloaded.

## Deployment checks

- Confirm anonymous requests for the workspace backup and application source require sign-in. Test role changes with separate disposable owner, editor and viewer accounts.
- Check that the source download matches the reviewed release. Include only reproducible build inputs. Keep secrets in the runtime environment or a private volume.
- Exercise backup restoration on a disposable instance and confirm that backups remain outside the web root.
- Check the installed dependency tree with `npm audit`. For the optional CLI, also run `npm audit --prefix integrations/claude`.
- Arrange a separate review before opening a hosted service to untrusted users. Include account separation, offline data handling, provider permissions, imports and bridge updates.

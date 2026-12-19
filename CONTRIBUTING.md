# Contributing to Script Orchard

## Local development

Use Node.js 24.13+ and npm. Run `npm ci`, `npm run setup`, `npm run build` and `npm start`. The app serves the built frontend. Rebuild after UI changes and restart Node after server changes. For an isolated workspace, set `DATA_DIR` to an empty directory outside your checkout and use a temporary password.

- `src/` contains the React editor, styles and Godot runtime.
- `server/` contains the API, schema, SQLite migrations, game simulation and AI context builder.
- `bridge.mjs` serves the loopback workspace. `providers.mjs` checks sign-ins and invokes the subscription CLIs. `desktop.mjs` polls the paired server over SSH. `server/relay.ts` coordinates requests, streaming and cancellation.
- `tests/` includes unit tests, browser workflows and accessibility checks.

## Checks

```sh
npm run format:check
npm run lint
npm run build
npm test
npx playwright install chromium firefox webkit
npm run e2e:all
```

`npm run format` applies Prettier. `npm run lint` runs Oxlint with `.oxlintrc.json`. Errors, including missing React hook dependencies, fail CI. Warnings are advisory. Oxlint is used because typescript-eslint does not support TypeScript 7. CI (`.github/workflows/ci.yml`) runs these checks and the Chromium browser tests on every push and pull request. When adding or removing a tracked file, update both `source-files.json` and the `!` lines in `.dockerignore`.

The Godot runtime tests run in a scratch Godot 4.4+ project that contains the add-on under `res://addons/script_orchard/`: `godot --headless --script runtime.gd` and `godot --headless --script voice.gd`.

Use `npm run e2e` for Chromium alone. Leave `PW_BROWSER` unset for the three-engine suite. WebKit coverage provides an additional compatibility check. Before a public release, also check Safari on macOS and iOS, including typing, keyboard navigation, selecting text, offline drafts and downloading exports. Automated axe checks run in Chromium. Include a keyboard and screen-reader pass when changing navigation.

Unit tests run with Node's test runner. Browser tests create disposable workspaces on loopback. Keep `TEST_BRIDGE`, `TEST_MODEL` and `TEST_MEMORY` unset for provider-independent checks. Setting `TEST_BRIDGE=1` sends synthetic prompts to the signed-in Codex account and can consume subscription usage. Use `TEST_MEMORY=1` only with the embedding model available. Use `TEST_MODEL` to opt into a local model test.

For optional deployment checks, `node --env-file=.env tests/staging.mjs` verifies login and compares the current project with its JSON export. It uses loopback on `WRITER_PORT` (default 3000). Set it to the actual HTTP port, which may differ from the Docker port recorded in `.env`. Use a disposable workspace. This creates a temporary session and an audit event.

### Mobile and editor checks

Run `npx playwright test tests/mobile.spec.ts --browser=all` after building. The suite checks that selecting text leaves the editor in place, Board expansion and text sizes survive reloads, and capture and reading work at phone widths. Chromium also exercises the share target and a three-turn conversation. Check installation, the on-screen keyboard and sharing from another app on a real phone separately. Try disconnecting and reconnecting a disposable project with encrypted drafts enabled.

### Subscription relay checks

Run `node --test tests/relay.test.ts` to exercise key validation, streaming, owner-only model access and cancellation with simulated responses. No provider account is required. For a live check, use a disposable project with fictional content and a provider account authorized for the test. Each generation consumes plan usage.

1. [Pair one SSH bridge](OPERATIONS.md#pair-a-computer-for-remote-ai). Use **subscriptions.key** alone to exercise the subscription path without Ollama or the backup helper.
2. As owner, test **Open workspace**, the server’s LAN address on a trusted network and the HTTPS website separately. Use HTTPS or run a plain HTTP check from the server itself to keep credentials off the network. Never publish private addresses or session cookies.
3. At each address, refresh models and [preview a short prompt](GUIDE.md#ai-and-subscriptions). Request a different random word from each provider and check the returned text. Verify the website reports **Paired computer via SSH**. Test a queued job at the address where it was created.
4. Sign out after testing. Confirm editor and viewer accounts cannot use the subscriptions. Quit the bridge, wait for the heartbeat to expire and refresh the website’s model list. Restart the bridge and verify recovery.

## Changes and reports

Describe what a writer sees, the smallest steps to reproduce it, and how you tested the change. Use invented scenes and characters for examples. Check at least one narrow viewport when changing editor controls. Add a regression test when fixing data loss or import problems. Exercise upgrades against a disposable database before changing the schema.

Keep credentials, personal writing, backups, model caches, deployment addresses and private game paths outside source control. Use [the security reporting process](SECURITY.md) for sensitive findings.

## Source releases

Use plain source files and keep personal configuration outside the tracked tree. List new source files in `source-files.json` and add a matching inclusion line to `.dockerignore`. The build reads only those files and places the archive in `release/source.zip`. Rebuild after changing code, tests, documentation or licenses. Review the uncompressed archive, build it in a fresh directory, and check its contents against the source actually deployed. Never distribute a copy of the development database or the private repository history.

## Build a versioned release

Add a section to `CHANGELOG.md` with the exact version heading, for example `## 0.10.0`. The release workflow takes the notes for a new GitHub release from that section in the verified source archive.

1. Set the stable version in `package.json`, `package-lock.json` and `src/plugin.cfg`. Update pinned image and archive examples in README.md and OPERATIONS.md. Check `packaging/BRIDGE.md` as a standalone README because the bridge archives install it under that name. Check that the release file manifest and Docker allowlist match Git. Review all generated notices and test the tagged code before publishing.
2. Run `npm ci`, `npm test`, `npm run e2e:all` after building the editor, and `npm run package:bridge`. The latter downloads both official x64 Node distributions and verifies the pinned SHA-256 hashes before extracting the runtime. Review both hashes and update the version in `packaging/build.mjs` together for runtime upgrades.
3. Run `npm run test:bridge` on the target operating system. The test extracts the OS-specific archive with `tar`, starts a temporary server and verifies the packaged launcher and Godot output. To exercise the release image locally use `bash ci/release-image.sh` on an amd64 Docker host after building the bridge archives.
   Building the Windows tray requires the .NET Framework compiler on Windows or Mono (`mono-mcs libmono-system-windows-forms4.0-cil`) on Linux. For local builds, set `GITHUB_REPOSITORY` to the intended owner/repository if there is no HTTPS origin. GitHub Actions uses the release repository. Protect its tags and releases as they supply executable updates. The bridge smoke test stages an upgrade in a disposable copy using a simulated GitHub response and the real release archive.

4. For automatic image publishing, create the **script-orchard** repository under the desired Docker Hub profile with the intended visibility. The image includes the application source. In GitHub Actions settings, set repository variable `DOCKERHUB_USERNAME` and repository secret `DOCKERHUB_TOKEN` (Docker Hub read/write access, no delete permission needed). The workflow skips the push with a warning when either value is missing. To publish later, re-run the **dockerhub** job for the original tag. It verifies the checksum and revision of the existing GitHub release image before pushing the exact version.
   For the Windows installer, run `.\packaging\installer.ps1` in PowerShell after packaging. Install Inno Setup 6 first or pass `-Compiler` with the full path to ISCC.exe. The script verifies the ZIP, builds the per-user installer and updates SHA256SUMS. The Windows release job tests install, startup, settings retention and uninstall before publishing the installer alongside both portable archives.

5. Push a stable tag matching the version, such as `v0.10.0`, to the intended repository. The **Build release** workflow builds the source, bridges and Docker image, runs native Linux and Windows checks and verifies checksums. The publish job creates a release with that repository’s visibility and attaches the artifacts. The Docker Hub and RPM jobs follow publication. The workflow can also be run against a tag from Actions. Publishing a release for an existing tag triggers it too. Existing attachments are never overwritten.
6. **Package Desktop Bridge RPM** verifies the published Linux archive against `SHA256SUMS`, builds the RPM and tests installation, GTK imports, unprivileged use and removal on openSUSE Leap, Tumbleweed and Red Hat UBI. All images must pass before the RPM and its separate `.sha256` file are uploaded. For a packaging-only fix, increment `Release` in `packaging/bridge.spec` and run the workflow from `master` with the existing tag. Set `test_revision` to an existing release number to test that published RPM without uploading anything. Leave it empty to build and publish.
7. Verify the downloadable files using their checksums and test `docker load` on a fresh machine. For application changes, increment the version and create a new tag.

The workflow uses GitHub-hosted runners and GitHub's built-in token. Only the final upload job requests write permission. Protect release tags and restrict write access to trusted maintainers. The optional Docker Hub job uses separate registry credentials. [Jenkins](OPERATIONS.md#optional-jenkins-deployment) builds, tests and deploys only the `staging` branch.

### Signing an RPM

The workflow currently publishes unsigned RPMs. For a release key, use a protected signing machine with GnuPG and `rpmsign`. Generate the key once if needed, set a passphrase when prompted and keep an offline backup and revocation certificate. Keep the private key out of the repository and build artifacts.

```sh
gpg --quick-generate-key 'Script Orchard RPM releases' rsa3072 sign 2y
gpg --list-secret-keys --fingerprint 'Script Orchard RPM releases'
```

Set `fingerprint` to the full fingerprint and `file` to the RPM filename. Export the public key and publish its fingerprint through an independent trusted channel.

```sh
gpg --armor --export "$fingerprint" > RPM-GPG-KEY-script-orchard.asc
```

For an already published RPM, verify the original checksum and provenance, then create a detached signature. Publish the `.asc` file alongside the unchanged RPM. Users who have authenticated and imported the public key can run the verification command. Zypper and DNF do not check this separate file automatically.

```sh
gpg --armor --local-user "$fingerprint" --detach-sign "$file"
gpg --verify "$file.asc" "$file"
```

For native package-manager verification, sign an unpublished RPM **before** computing its final checksum. Use a new RPM revision if an unsigned copy has already shipped. The automated upload must wait for this step if you integrate signing into the workflow.

```sh
# RPM 6 with GnuPG
rpmsign --addsign --key-id "$fingerprint" "$file"
# On RPM 4 use this command instead
# rpmsign --define "_gpg_name $fingerprint" --addsign "$file"
sha256sum "$file" > "$file.sha256"
```

Test in a clean environment. Compare the displayed fingerprint with the trusted value before importing the public key, then check for a valid signature from that key in the verbose output. A digest check alone is insufficient.

```sh
gpg --show-keys --fingerprint RPM-GPG-KEY-script-orchard.asc
sudo rpmkeys --import RPM-GPG-KEY-script-orchard.asc
rpmkeys --checksig --verbose "$file"
```

See the [RPM signing manual](https://rpm.org/docs/6.0.x/man/rpmsign.1) and [Red Hat's RPM signing instructions](https://docs.redhat.com/en/documentation/red_hat_enterprise_linux/9/html/packaging_and_distributing_software/advanced-topics).

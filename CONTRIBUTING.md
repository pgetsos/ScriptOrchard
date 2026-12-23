# Contributing to Script Orchard

## Local development

Use Node.js 26.13+ and npm. Run `npm ci`, `npm run setup`, `npm run build` and `npm start`. The app serves the built frontend. Rebuild after UI changes and restart Node after server changes. For an isolated workspace, set `DATA_DIR` to an empty directory outside your checkout and use a temporary password.

- `src/` contains the React editor, styles and Godot runtime. `src/game/` has one file per Game page, and `src/parts.ts` lists the pages and panels that load on demand.
- `server/` contains the API, schema, SQLite migrations, imports, exports and AI context builder.
- `shared/` contains what the server and the editor both use, such as the document model, cleaning of formatted text and the game simulation.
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

`npm run format` applies Prettier. `npm run lint` runs Oxlint with `.oxlintrc.json`. Errors, including missing React hook dependencies, fail CI. Warnings are advisory. Oxlint is used because typescript-eslint does not support TypeScript 7. CI (`.github/workflows/ci.yml`) runs these checks on every push and pull request, plus the unit tests on Windows, the browser tests in Chromium, Firefox and WebKit, the Bridge packages and the Docker image. The files in a package come from the imports of its programs (`packaging/contents.mjs`), so a new module needs no packaging change. After adding or removing a tracked file, run `npm run files`. It updates `source-files.json` and `.dockerignore`.

The Godot runtime tests run in a scratch Godot 4.4+ project that contains the add-on under `res://addons/script_orchard/`: `godot --headless --script runtime.gd` and `godot --headless --script voice.gd`. `storyboard.gd` also needs the example from [Storyboard JSON v1](docs/storyboard-v1.md) as `example.json`. After changing route checks, run `ROUTE_GAMES=20000 node --test tests/routes.test.ts`.

The build fails when the first script grows past the limit in `ci/size.mjs`. Put new pages in `src/parts.ts`. Colours, widths and directions in styles follow `tests/styles.test.ts`. `tests/virtual.page.tsx` is the page that `virtual.spec.ts` opens. React’s strict checks only show in a development build.

Use `npm run e2e` for Chromium alone. Leave `PW_BROWSER` unset for the three-engine suite. WebKit coverage provides an additional compatibility check. Before a public release, also check Safari on macOS and iOS, including typing, keyboard navigation, selecting text, offline drafts and downloading exports. Automated axe checks run in Chromium. Include a keyboard and screen-reader pass when changing navigation.

Unit tests run with Node's test runner. Browser tests create disposable workspaces on loopback. Keep `TEST_BRIDGE`, `TEST_MODEL` and `TEST_MEMORY` unset for provider-independent checks. Setting `TEST_BRIDGE=1` sends synthetic prompts to the signed-in Codex account and can consume subscription usage. Use `TEST_MEMORY=1` only with the embedding model available. Use `TEST_MODEL` to opt into a local model test.

For optional deployment checks, `node --env-file=.env tests/staging.mjs` verifies login and compares the current project with its JSON export. It uses loopback on `WRITER_PORT` (default 3000). Set it to the actual HTTP port, which may differ from the Docker port recorded in `.env`. Use a disposable workspace. This creates a temporary session and an audit event.

For a stability run, use `node --expose-gc tests/desktop-soak.mjs 600`. It creates a temporary million-word manuscript, repeatedly saves, checks the word count, verifies scheduled snapshots and reopens the database. The result reports retained JavaScript heap and peak sampled RSS in MiB.

For a Desktop candidate, use the artifact-only workflow on staging. The Flatpak build follows the [Electron BaseApp and Zypak packaging guidance](https://docs.flatpak.org/en/latest/electron.html). Validate the generated bundle and permissions before any store submission.

### Texts and languages

English is the key. Write `t("Moved {name}", { name })`, `plural(n, { one: "{n} scene", other: "{n} scenes" })`, or `<T>` when markup is inside. Keep a sentence in one piece. Use `src/dates.ts` for dates and lists and `number()` for numbers. Never translate a value that is saved, sent or compared; translate it where it is shown. On the server, throw `problem("At most {n} links.", { n })`.

`npm run lint` finds texts without `t()`, missing or unused translations and wrong placeholders. `node ci/i18n.mjs --missing el` lists what Greek lacks and `--write` sorts the file. Mark exceptions with `// not translated: why`.

To add a language, create `src/locales/<code>.json` with `{}`, fill in what `--missing <code>` prints and run `--write`. Plural forms are extra keys, such as `"{n} scenes|few"`. To test the layout, build with `NODE_ENV=development npx vite build` and open `/?lang=en-XA` for longer texts or `/?lang=ar-XB` for right to left.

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

Use plain source files and keep personal configuration outside the tracked tree. Run `npm run files` to list new source files in `source-files.json`. The build reads only those files and places the archive in `release/source.zip`. Rebuild after changing code, tests, documentation or licenses. Review the uncompressed archive, build it in a fresh directory, and check its contents against the source actually deployed. Never distribute a copy of the development database or the private repository history.

## Build standalone Desktop

Use Node.js 26 and run `npm ci`, `npm run build` and `node --test tests/standalone.test.ts`. The integration test creates a temporary local workspace and checks that edits survive a restart and that requests from outside the window are denied.

Dispatch [Build standalone Desktop candidate](.github/workflows/desktop.yml) on the intended commit. The standalone version comes from `desktopVersion` in `packaging/standalone/policy.json`. Keep the Flatpak release metadata in sync. The workflow takes Node.js from `packaging/runtime.mjs` and Electron from `packaging/standalone/electron.mjs`, both with pinned hashes, then runs `npm run stage:desktop` on Windows and Linux. Each job tests the packaged app in a temporary profile. Try the artifacts of a run before you tag its commit. They include the per-user Windows installer, DEB, RPM, Flatpak, AppImage and matching source ZIP.

Publish only the artifacts of a successful run. Desktop tags start with `desktop-v`, such as `desktop-v1.0.0` or `desktop-v1.1.0-rc.1`. The web release workflow uses `v` tags.

Tag the exact tested commit after merging it into master. Dispatch [Prepare Desktop release](.github/workflows/desktop-release.yml) on master with the tag and ID of a Desktop candidate run whose Windows and Linux x64 builds passed. It verifies both original archives, signs the standalone RPM in the protected environment, checks installation on openSUSE Leap and creates a draft. A tag with `-rc.` makes it a prerelease. Review the files and replace the draft notes before publishing. Leave **Set as the latest release** off, because the Bridge looks for its updates in the latest release.

## Build a versioned release

Add a section to `CHANGELOG.md` with the exact version heading, for example `## 0.10.0`. The release workflow takes the notes for a new GitHub release from that section in the verified source archive.

1. Set the stable version in `package.json`, `package-lock.json` and `src/plugin.cfg`. Update pinned image and archive examples in README.md and OPERATIONS.md. Check `packaging/BRIDGE.md` as a standalone README because the bridge archives install it under that name. Check that the release file manifest and Docker allowlist match Git. Review all generated notices and test the tagged code before publishing.
2. Run `npm ci`, `npm test`, `npm run e2e:all` after building the editor, and `npm run package:bridge`. The latter downloads both official x64 Node distributions and verifies the pinned SHA-256 hashes before extracting the runtime. The version and hashes are in `packaging/runtime.mjs`. Update them together for runtime upgrades.
3. Run `npm run test:bridge` on the target operating system. The test extracts the OS-specific archive with `tar`, starts a temporary server and verifies the packaged launcher and Godot output. To exercise the release image locally use `bash ci/release-image.sh` on an amd64 Docker host after building the bridge archives.
   Building the Windows tray requires the .NET Framework compiler on Windows or Mono (`mono-mcs libmono-system-windows-forms4.0-cil`) on Linux. For local builds, set `GITHUB_REPOSITORY` to the intended owner/repository if there is no HTTPS origin. GitHub Actions uses the release repository. Protect its tags and releases as they supply executable updates. The bridge smoke test stages an upgrade in a disposable copy using a simulated GitHub response and the real release archive.

4. For automatic image publishing, create the **script-orchard** repository under the desired Docker Hub profile with the intended visibility. The image includes the application source. In GitHub Actions settings, set repository variable `DOCKERHUB_USERNAME` and repository secret `DOCKERHUB_TOKEN` (Docker Hub read/write access, no delete permission needed). The workflow skips the push with a warning when either value is missing. To publish later, re-run the **dockerhub** job for the original tag. It verifies the checksum and revision of the existing GitHub release image before pushing the exact version.
   For the Windows installer, run `.\packaging\installer.ps1` in PowerShell after packaging. Install Inno Setup 6 first or pass `-Compiler` with the full path to ISCC.exe. The script verifies the ZIP, builds the per-user installer and updates SHA256SUMS. The Windows release job tests install, startup, settings retention and uninstall before publishing the installer alongside both portable archives.

5. Push a stable tag matching the version, such as `v0.13.0`, to a commit on `master` that passed CI. The **Build release** workflow waits for CI if needed, builds and tests every file, signs the RPM and the update list and publishes everything in one step. If a required part fails, nothing is published. Builds for macOS and ARM are experimental and may be missing. The Docker Hub job follows. The workflow can also be run against a tag from Actions. Existing attachments are never overwritten.
6. **Package Desktop Bridge RPM** builds the RPM from the same run, [signs it](#signing-an-rpm) and tests installation, GTK imports, unprivileged use and removal on openSUSE Leap, Tumbleweed and Red Hat UBI. All images must pass before the RPM, checksum and any public key are uploaded. For a packaging-only fix, increment `Release` in `packaging/bridge.spec` and run the workflow from `master` with the existing tag. Set `test_revision` to an existing revision to test that published RPM without uploading anything. Check `signing_test` with an empty `test_revision` to build with a disposable signing key and skip publication. Leave both unset for normal publication.
7. Verify the downloadable files using their checksums and test `docker load` on a fresh machine. For application changes, increment the version and create a new tag.

The workflow uses GitHub-hosted runners and GitHub's built-in token. Only upload jobs request write access to repository contents. The RPM dispatch job has Actions write access to start **Package Desktop Bridge RPM** on the same tag and waits for that run to succeed. Protect release tags and restrict write access to trusted maintainers. The optional Docker Hub job uses separate registry credentials. [Jenkins](OPERATIONS.md#optional-jenkins-deployment) builds, tests and deploys only the `staging` branch.

### Signing an RPM

The release workflow can sign RPMs automatically. The signing job uses the GitHub environment `rpm-signing` on a separate runner. It checks the key against the full fingerprint, signs the RPM, verifies it in a fresh RPM database, then computes the final checksum. The public key ships as `<filename>.rpm.pub.asc`. Publish its fingerprint through a separate trusted channel so users can authenticate that key.

1. In **Settings → Environments**, create `rpm-signing`. Restrict deployments to the `master` branch and trusted release tags (`v*`). Protect those refs against unauthorized changes. Add required reviewers if you want approval before signing. Keep the separate `rpm-signing-test` environment free of secrets.
2. On a trusted machine, use a dedicated, passphrase-protected RSA signing key. Generate it once if needed. Keep an offline backup and revocation certificate. Never commit the private key or paste it into a workflow or chat.

```sh
gpg --quick-generate-key 'Script Orchard RPM releases' rsa3072 sign 2y
gpg --list-secret-keys --fingerprint 'Script Orchard RPM releases'
```

3. Configure the following values. Set the repository variable first to prevent an unsigned release during setup.

| GitHub location | Name | Value |
| --- | --- | --- |
| Settings → Secrets and variables → Actions → Variables | `RPM_GPG_FINGERPRINT` | Full 40-character primary key fingerprint without spaces. This is public. |
| Settings → Environments → rpm-signing → Environment secrets | `RPM_GPG_PRIVATE_KEY` | Complete ASCII-armored private key export, including header, footer and line breaks. |
| Same environment | `RPM_GPG_PASSPHRASE` | The single-line passphrase protecting that key. |

With GitHub CLI authenticated in this checkout, use the following commands in Bash. Replace the fingerprint with your own. The last command prompts for the passphrase.

```sh
fingerprint=YOUR_FULL_PRIMARY_KEY_FINGERPRINT
gh variable set RPM_GPG_FINGERPRINT --body "$fingerprint"
gpg --armor --export-secret-keys "$fingerprint" | gh secret set RPM_GPG_PRIVATE_KEY --env rpm-signing
gh secret set RPM_GPG_PASSPHRASE --env rpm-signing
```

The fingerprint is published in `packaging/BRIDGE.md`, so a missing setting, a wrong fingerprint or a failed verification stops the whole release. Keep the fingerprint variable in place when rotating secrets. The disposable-key test checks the signing process without reading the production environment.

#### Existing downloads and manual signing of an RPM

Signing changes the bytes and checksum. To ship a natively signed RPM for an existing version, increment its RPM revision and rebuild from the published archive. Alternatively, set `file` to the verified original filename and create a detached signature. Publish the `.asc` file and exported public key alongside the unchanged RPM. Zypper and DNF do not check this separate signature automatically.

```sh
gpg --armor --export "$fingerprint" > RPM-GPG-KEY-script-orchard.asc
gpg --armor --local-user "$fingerprint" --detach-sign "$file"
gpg --verify "$file.asc" "$file"
```

For manual native signing, sign an unpublished RPM **before** computing its final checksum.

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

### Sign the updates

Desktop and the Bridge can refuse updates that you did not sign. Until a key exists, signatures are off and the app says so.

1. In **Settings → Environments**, create `release`. Allow only the branch `master` and tags `v*`, and add yourself as a required reviewer.
2. On a trusted computer, run `node packaging/sign.mjs create /path/outside/the/repository/update.key`. This also writes `packaging/update-key.pub`.
3. Run `gh secret set UPDATE_SIGNING_KEY --env release < /path/outside/the/repository/update.key`.
4. Keep an offline copy of the private key. Without it, installed copies cannot take another update by themselves.
5. Commit `packaging/update-key.pub` and run `npm run files` to list it.

With only one of the public key and the secret, a release stops on purpose. To change the key, run `create` again with a new file. Releases then list both public keys. Replace the secret only after people have had time to install such a release, and remove the old public key later.

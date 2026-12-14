# Contributing to Script Orchard

## Local development

Use Node.js 24.13+ and npm. Run `npm ci`, `npm run setup`, `npm run build` and `npm start`. The app serves the built frontend. Rebuild after UI changes and restart Node after server changes. For an isolated workspace, set `DATA_DIR` to an empty directory outside your checkout and use a temporary password.

- `src/` contains the React editor, styles and Godot runtime.
- `server/` contains the API, schema, SQLite migrations, game simulation and AI context builder.
- `bridge.mjs`, `providers.mjs` and `desktop.mjs` run on the writer's own machine.
- `tests/` includes unit tests, browser workflows and accessibility checks.

## Checks

```sh
npm run build
npm test
npx playwright install chromium firefox webkit
npm run e2e:all
```

Use `npm run e2e` for Chromium alone. Leave `PW_BROWSER` unset for the three-engine suite. WebKit coverage provides an additional compatibility check. Before a public release, also check Safari on macOS and iOS, including typing, keyboard navigation, selecting text, offline drafts and downloading exports. Automated axe checks run in Chromium. Include a keyboard and screen-reader pass when changing navigation.

Unit tests run with Node's test runner. Browser tests create disposable workspaces on loopback. Keep `TEST_BRIDGE`, `TEST_MODEL` and `TEST_MEMORY` unset for provider-independent checks. Setting `TEST_BRIDGE=1` sends synthetic prompts to the signed-in Codex account and can consume subscription usage. Use `TEST_MEMORY=1` only with the embedding model available. Use `TEST_MODEL` to opt into a local model test.

For optional deployment checks, `node --env-file=.env tests/staging.mjs` verifies login and compares the current project with its JSON export. It uses loopback on `WRITER_PORT` (default 3000). Set it to the actual HTTP port, which may differ from the Docker port recorded in `.env`. Use a disposable workspace. This creates a temporary session and an audit event.

## Changes and reports

Describe what a writer sees, the smallest steps to reproduce it, and how you tested the change. Use invented scenes and characters for examples. Check at least one narrow viewport when changing editor controls. Add a regression test when fixing data loss or import problems. Exercise upgrades against a disposable database before changing the schema.

Keep credentials, personal writing, backups, model caches, deployment addresses and private game paths outside source control. Use [the security reporting process](SECURITY.md) for sensitive findings.

## Source releases

Use plain source files and keep personal configuration outside the tracked tree. List new source files in `source-files.json` and add a matching inclusion line to `.dockerignore`. The build reads only those files and places the archive in `release/source.zip`. Rebuild after changing code, tests, documentation or licenses. Review the uncompressed archive, build it in a fresh directory, and check its contents against the source actually deployed. Never distribute a copy of the development database or the private repository history.

## Build a versioned release

1. Set the stable version in `package.json` and `package-lock.json`. Check that the release file manifest and Docker allowlist match Git. Review all generated notices and test the tagged code before publishing.
2. Run `npm ci`, `npm test`, `npm run e2e:all` after building the editor, and `npm run package:bridge`. The latter downloads both official x64 Node distributions and verifies the pinned SHA-256 hashes before extracting the runtime. Review both hashes and update the version in `packaging/build.mjs` together for runtime upgrades.
3. Run `npm run test:bridge` on the target operating system. The test extracts the OS-specific archive with `tar`, starts a temporary server and verifies the packaged launcher and Godot output. To exercise the release image locally use `bash ci/release-image.sh` on an amd64 Docker host after building the bridge archives.
   Building the Windows tray requires the .NET Framework compiler on Windows or Mono (`mono-mcs libmono-system-windows-forms4.0-cil`) on Linux. For local builds, set `GITHUB_REPOSITORY` to the intended owner/repository if there is no HTTPS origin. GitHub Actions uses the release repository. Protect its tags and releases as they supply executable updates. The bridge smoke test stages an upgrade in a disposable copy using a simulated GitHub response and the real release archive.

4. For automatic image publishing, create the **script-orchard** repository under the desired Docker Hub profile with the intended visibility. The image includes the application source. In GitHub Actions settings, set repository variable `DOCKERHUB_USERNAME` and repository secret `DOCKERHUB_TOKEN` (Docker Hub read/write access, no delete permission needed). The workflow skips the push with a warning when either value is missing. To publish later, re-run the **dockerhub** job for the original tag. It verifies the checksum and revision of the existing GitHub release image before pushing the exact version.
   For the Windows installer, run `.\packaging\installer.ps1` in PowerShell after packaging. Install Inno Setup 6 first or pass `-Compiler` with the full path to ISCC.exe. The script verifies the ZIP, builds the per-user installer and updates SHA256SUMS. The Windows release job tests install, startup, settings retention and uninstall before publishing the installer alongside both portable archives.

5. Push a stable tag matching the version, such as `v0.7.3`, to the intended repository. The **Build release** workflow builds the source, bridges and Docker image, runs native Linux and Windows checks and verifies checksums. Its final job creates a release with that repository's visibility and attaches the artifacts. The workflow can also be run against a tag from Actions. Publishing a release for an existing tag triggers it too. Existing attachments are never overwritten.
6. Verify the downloadable files using `SHA256SUMS` and test `docker load` on a fresh machine. If a release needs different files, increment the version and create a new tag.

The workflow uses GitHub-hosted runners and GitHub's built-in token. Only the final upload job requests write permission. Protect release tags and restrict write access to trusted maintainers. The optional Docker Hub job uses separate registry credentials. [Jenkins](OPERATIONS.md#optional-jenkins-deployment) builds, tests and deploys only the `staging` branch.

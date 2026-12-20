# Script Orchard Desktop

Write locally in an Electron window on Windows or Linux x64. Desktop starts its own private workspace and integrations. You can write offline without a server account, Docker, Node.js or a separate Bridge. To collaborate on one workspace from multiple computers, use the [hosted application](../README.md#install-with-docker). Desktop does not automatically sync with a hosted installation.

This guide covers **0.10.0 Preview 5 on staging**, including Preview 4 features. The [public Preview 1](https://github.com/pgetsos/ScriptOrchard/releases/tag/desktop-v0.10.0-preview.1) has fewer features and stores its owner key in plain text.

## Install or upgrade

1. Before upgrading, quit Desktop and copy the entire local workspace to private storage. Use **Workspace → Show local files** to locate it. Preserve any external backups separately. The default local folders are under `%APPDATA%\Script Orchard Desktop\local` on Windows and `~/.config/Script Orchard Desktop/local` on Linux. A custom XDG configuration can change the Linux location.
2. Open the [Desktop workflow](https://github.com/pgetsos/ScriptOrchard/actions/workflows/desktop.yml?query=branch%3Astaging) and select the successful run for the desired staging commit. Sign in to GitHub and download **standalone-Windows** or **standalone-Linux**. Extract the artifact. These are temporary unsigned test builds.
3. Choose one package. On Windows run the per-user **Setup.exe**. On Debian or Ubuntu use `sudo apt install ./script-orchard-desktop_*.deb` from the extracted folder. For AppImage run `chmod +x ScriptOrchard-Desktop-*.AppImage` and launch the file. On systems with restricted user namespaces prefer the DEB with its AppArmor profile. Keep the Chromium sandbox enabled.
4. Save your recovery key separately under **Settings → Desktop**. Desktop protects the owner credential with the operating system or a startup passphrase. Keep Preview 1’s original folder including `owner-password.txt` before migrating. For rollback use a matching copy from before the upgrade. A newer database schema is refused by older builds that enforce the schema check.

## First launch

![Three writing presets on first launch](desktop-presets.png)

Choose a preset. **Novelist** keeps the manuscript, planning, Codex and revision tools. **Screenwriter** adds a monospaced scene editor with screenplay cues and sequence labels. **Game writer** shows branching dialogue, quests, playtesting and game exports. Switch under **Settings → Appearance → Workspace preset**. The choice applies to your account across its projects and preserves existing game data. Earlier writing-only accounts start as Novelist.

![Recent projects and the project creation shortcut](desktop-projects.png)

From **Projects**, choose **Start a project**, pick a template, then enter a title. Blank starts with one scene. Novel and Screenplay supply a three-act outline. Game provides an opening choice with two paths. Joining an existing universe shares designated Codex entries. Leave it unchecked for an independent project. The hosted workspace owner creates projects for the team.

## Write and resume

![The Lantern Tide open in the desktop manuscript editor](desktop-writing.png)

- **File → Recent projects** reopens a manuscript. Under **Settings → Desktop**, choose the last project, project list or original project at startup. Available recovery drafts take priority. Scene tabs, the split view, cursor and scroll position are remembered locally.
- Use **More → Typewriter mode** to keep the current line centered in focus mode. Escape leaves focus. Under **Settings → Appearance → Layout, theme and shortcuts**, reassign the Ctrl+Alt keys for Review (K), Focus (F), Projects (P), Codex (C) and Workshop (W).
- Right-click a word for system spelling suggestions when available. The personal dictionary under **Appearance** supplies exceptions for Script Orchard proofreading. Native spelling and the proofreading dictionary are independent.
- Enable background AI notifications under **Appearance**. While the app is running and your project is open, newly completed jobs can show a generic Workshop notification. In a browser, grant notifications permission. Provider accounts and optional local tools still require their own setup.

## Move a manuscript safely

![Portable project and encryption options in Export](desktop-portable.png)

Choose **Export → Save portable project**. A `.scriptorchard` file includes the current project with its Codex, game data, embedded artwork and linked media. Export checks the 128 MiB limit including encoded media. Missing media must be repaired first. To encrypt this copy, check **Encrypt portable backup** and enter a passphrase of at least 12 characters twice. Keep it separate from the file. The passphrase cannot be reset. Browser encryption requires HTTPS or localhost.

Drop one file into the editor or use **File → Import**. Installed packages also support **Open with** on compatible desktops. AppImage users may need to select the executable manually. Unlock encrypted projects in the preview and choose **Import as new project**. The source project stays intact. A portable file is a snapshot, so export again after further changes. Ordinary JSON, DOCX, Markdown ZIP and Fountain imports have a 32 MiB desktop limit and can replace the current project after comparison.

## Back up and recover

- Under **Settings → Workspace**, select hourly or daily backups, retention and a folder. Reopen Desktop to apply changes. Backups run while the app is open. Each new scheduled or manual workspace snapshot is restored to an isolated temporary database and checked before it replaces older copies. Allow disk space for the temporary copy.
- Use **Workspace → Back up and restore** to create a snapshot. **Verify and compare** shows changes for the open book. Restore one scene’s text, recover deleted scene text into the first chapter, or restore the project. Restoring creates a safety copy. If live media is missing, a verified project backup can repair it. The incomplete pre-restore database stays in the backup folder as `writer-incomplete-…sqlite` outside automatic retention. A project restore preserves account settings and shared Codex entries.
- **Workspace → Recovery drafts** lists interrupted edits. Recover a draft into a new project if its original project is gone. You can also save a JSON copy or discard it. Linked media may be unavailable.
- A portable backup does not include earlier revisions, account information or the separate desktop worker queue. Workspace database copies, recovery drafts and working files remain unencrypted by the app. Protect their folders with OS permissions and disk encryption. See the [privacy policy](../PRIVACY.md).

## Local settings and troubleshooting

![Desktop startup, recovery and update controls](desktop-settings.png)

**Change folders.** In **Settings → Desktop**, choose a private parent directory. On restart Desktop uses a separate `ScriptOrchard` subfolder. This leaves your earlier workspace untouched. Transfer projects by portable file or choose the default on restart. Avoid shared or actively synchronized directories. If a custom drive is unavailable, reconnect it or choose the default location.

**Updates.** Desktop checks public GitHub releases at startup and once a day while open. Disable automatic checks under **Desktop** or use **Check for updates**. Downloads require the expected package name, size and GitHub SHA-256 digest. Save to a new filename and close Desktop before manually installing. Staging artifacts are excluded.

**Diagnostics.** After a failure, reopen the app and use **Export local diagnostics**. Review the JSON before sharing it. It contains platform and runtime versions with recent startup, backend or renderer failure categories and times. Nothing is submitted automatically.

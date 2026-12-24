# Script Orchard Desktop

Write locally in an Electron window on Windows or Linux x64. Desktop starts its own private workspace and integrations. You can write offline without a server account, Docker, Node.js or a separate Bridge. To collaborate on one workspace from multiple computers, use the [hosted application](../README.md#install-with-docker). Desktop does not automatically sync with a hosted installation.

This guide covers [Desktop 1.0.1](https://github.com/pgetsos/ScriptOrchard/releases/tag/desktop-v1.0.1) for Windows and Linux x64. Preview 1 stored its owner key in plain text. Keep that key with your original workspace when upgrading.

## Install or upgrade

1. Before upgrading, quit Desktop and copy the entire local workspace to private storage. Use **Workspace → Show local files** to locate it. Preserve any external backups separately. The default local folders are under `%APPDATA%\Script Orchard Desktop\local` on Windows and `~/.config/Script Orchard Desktop/local` on Linux. A custom XDG configuration can change the Linux location.
2. Choose your installer from [Desktop 1.0.1](https://github.com/pgetsos/ScriptOrchard/releases/tag/desktop-v1.0.1) and download `SHA256SUMS`. On Windows use `Get-FileHash .\ScriptOrchard-Desktop-1.0.1-windows-x64-Setup.exe` and compare the SHA-256 value. On Linux run `sha256sum --ignore-missing -c SHA256SUMS` in the download folder and confirm the installer is listed as OK. The Windows installer is unsigned. For the signed RPM download the matching `.rpm.pub.asc` and check its fingerprint using `gpg --show-keys --fingerprint *.rpm.pub.asc` against the project key `A107 387D 8201 C727 C2DD 5C05 4708 044D 703E B4B1`. Only after confirming the fingerprint, run `sudo rpmkeys --import ./ScriptOrchard-Desktop-*-linux-x64.rpm.pub.asc` and `rpmkeys --checksig --verbose ./ScriptOrchard-Desktop-*-linux-x64.rpm` and check that the signature passes.
3. Choose one package. On Windows run the per-user **Setup.exe**. On Debian or Ubuntu use `sudo apt install ./script-orchard-desktop_*.deb` from the download folder. For AppImage run `chmod +x ScriptOrchard-Desktop-*.AppImage` and launch the file. It needs the system library `libatomic`, which most desktops have. If Desktop asks for it, install `libatomic1` on Debian, Ubuntu or openSUSE, or `libatomic` on Fedora. The DEB and RPM install it by themselves. On systems with restricted user namespaces prefer the DEB with its AppArmor profile. Keep the Chromium sandbox enabled. On openSUSE install the local RPM with `sudo zypper install ./ScriptOrchard-Desktop-*-linux-x64.rpm`. On Fedora use `sudo dnf install ./ScriptOrchard-Desktop-*-linux-x64.rpm`. For the experimental Flatpak, configure Flathub for the Freedesktop 25.08 runtime and use `flatpak install --user ./io.github.pgetsos.ScriptOrchard.flatpak`. This is a local bundle. Its sandbox uses separate storage and may limit external tools.
4. Save your recovery key separately under **Settings → Desktop**. Desktop protects the owner credential with the operating system or a startup passphrase. Keep Preview 1’s original folder including `owner-password.txt` before migrating. For rollback use a matching copy from before the upgrade. A newer database schema is refused by older builds that enforce the schema check.

## Choose where to work

Desktop opens your local workspace. To use a server instead, choose **Projects → Hosted workspace** or **File → Connect to hosted workspace** and enter its address, such as `writer.example.org`. HTTPS is assumed. HTTP is allowed only on loopback. Hosted mode uses its own temporary browser session with no local Desktop controls or automatic sync. It requires the server to be reachable. This temporary window cannot save offline drafts. For offline work use a local workspace or enable offline writing in your regular browser.

## First launch

![Three writing presets on first launch](desktop-presets.png)

Choose a preset. **Novelist** keeps the manuscript, planning, Codex and revision tools. **Screenwriter** adds a monospaced scene editor with screenplay cues and sequence labels. **Game writer** shows branching dialogue, quests, playtesting and game exports. Switch under **Settings → Appearance → Workspace preset**. The choice applies to your account across its projects and preserves existing game data. Earlier writing-only accounts start as Novelist. Under **Preset for this project**, pick an override or return to **Use workspace preset**. Other writers keep their own choices. Screenwriter detects scene headings, uppercase character cues, parentheticals and dialogue. The page and minute estimates use a rough page per minute. For a printable copy, open **Export** and choose the **Screenplay** preset.

![Recent projects and the project creation shortcut](desktop-projects.png)

A new workspace opens on **Projects**. Start a project there, open a file from this computer, look around the sample project or connect to a hosted workspace. Nothing is listed under **Your projects** until you write something.

Choose **New project**, pick a template and enter a title. Blank starts with one scene. Novel and Screenplay supply a three-act outline. Game provides an opening choice with two paths and opens the Dialogue view. Clear **Use this template’s writing preset for this project** to keep your workspace default instead. Joining an existing universe shares designated Codex entries. Leave it unchecked for an independent project. The hosted workspace owner creates projects for the team.

## Write and resume

![The Lantern Tide open in the desktop manuscript editor](desktop-writing.png)

- **File → Pin project** keeps a book at the top of **Recent projects**. Up to eight pinned projects and eight recent file paths are remembered.
- **File → Recent projects** reopens a manuscript. Under **Settings → Desktop**, choose the last project, project list or original project at startup. Available recovery drafts take priority. Scene tabs, the split view, cursor and scroll position are remembered locally.
- In **Appearance → Layout, theme and shortcuts**, choose System to follow your device. Adjust width, margins, spacing and paragraph or sentence highlighting. Under **Appearance → Editor**, choose an **Autosave interval** from 0.3 seconds to 1 minute. Recovery drafts are kept between saves. The goals panel shows the word change of this session and starts a sprint. Use **Review → Find and replace** for project-wide replacement and review the matches before applying changes.
- Use **More → Typewriter mode** to keep the current line centered in focus mode. Escape leaves focus. All shortcuts are listed under **Settings → Appearance → Layout, theme and shortcuts**, where you can [change them](../GUIDE.md#find-your-way-and-protect-drafts). Earlier custom shortcuts take priority.
- Right-click a marked word in a scene to correct it, ignore it or add it to the project or general dictionary. Both lists are under **Settings › Appearance**. Other text fields, and scenes with **Mark mistakes while I write** turned off, use system spelling suggestions when available. There, the general choice also teaches the system dictionary, and removing the word in Script Orchard later does not remove it there.
- Enable background AI notifications under **Appearance**. While the app is running and your project is open, newly completed jobs can show a generic Workshop notification. In a browser, grant notifications permission. Provider accounts and optional local tools still require their own setup.

## Connect ChatGPT or Claude

Open **Settings → AI**. Desktop finds Codex and Claude Code on `PATH`, in their usual install folders, in the VS Code and Cursor extensions and inside the Codex and Claude desktop apps on Windows. If a program is installed but signed out, choose **Sign in** and finish in your browser. The provider’s own program keeps the credentials. Choose **Recheck** after you install or update one. ChatGPT shows how much of each plan limit is left and when it resets. Claude Code does not report this.

**Prompts** on the same page are the assistant’s starting points. Each writing preset has its own list, with prose prompts for novelists and dialogue and humor prompts for games. Edit, reorder, delete or add prompts, and choose which ones a new chat offers. **Restore defaults** brings the original list back. **Prompts for this project** travel with the project.

If yours is installed somewhere else, set `WRITER_CODEX` or `WRITER_CLAUDE` to the full path of the program before starting Desktop.

## Connect a Godot project

As owner, open **Game → Deliver → Export → Direct sync** and select **Choose Godot project…**. Pick the folder that contains `project.godot`. Script Orchard remembers it on this computer and writes only to `script_orchard_generated` inside it. `SCRIPT_ORCHARD_GODOT_DIR` still works and comes first. See [direct sync](../GUIDE.md#connect-a-project-for-direct-sync).

## Move a manuscript safely

![Portable project and encryption options in Export](desktop-portable.png)

Choose **Export → Save portable project**. A `.scriptorchard` file includes the current project with its Codex, game data, embedded artwork and linked media. Export checks the 128 MiB limit including encoded media. Missing media must be repaired first. To encrypt this copy, check **Encrypt portable backup** and enter a passphrase of at least 12 characters twice. Keep it separate from the file. The passphrase cannot be reset. Browser encryption requires HTTPS or localhost.

Drop one file into the editor or use **File → Import**. Installed packages also support **Open with** on compatible desktops. AppImage users may need to select the executable manually. Unlock encrypted projects in the preview and choose **Import as new project**. The source project stays intact. To edit a file in place, use the native **File → Import** or **Recent files** menu and choose **Open linked file** in the preview. Autosave goes to a new local project. During this session, **File → Save to linked project file** (Ctrl+Shift+P) updates the original after confirmation. A changed source is refused and a `.previous` copy is kept beside the file. Encrypted files require the original passphrase. Reopen the file to establish a new link after restarting. Drag and drop imports an independent copy. Other files, such as Word, Final Draft, Scrivener, Markdown or JSON, can be up to 32 MiB. See [Import a manuscript](../GUIDE.md#import-a-manuscript).

## Back up and recover

- **Settings → Workspace → Export encrypted workspace** writes an `.orchardbackup` file with the workspace database, revision history, media, accounts, credentials, worker queue and selected desktop preferences. It excludes unsaved recovery drafts, historical backup files, external tools and browser-only preferences. Save your work first and keep the passphrase separate.
- **Restore workspace** opens a trusted archive in a new location. Select a parent without an existing `ScriptOrchard` directory. Quit and reopen using the archive passphrase. Sessions are cleared. Restored AI jobs start paused. Review the provider, prompt and selected context before resuming them. Check the restored projects and reselect any external backup folder.
- **Move workspace on exit** copies the workspace after a clean shutdown. The original stays in place. Check the copy before retiring the original. Reopen the prior workspace by selecting its parent or choosing the default. Keep access to your previous backups.
- Under **Back up and restore**, check backup count, age and available space. Run **Test latest backup in isolation** before a major change. A low space warning means you should free space on the workspace or backup drive. Hosting administrators can run this same test from **Server backups**.

- Under **Settings → Workspace**, select hourly or daily backups, retention and a folder. Reopen Desktop to apply changes. Backups run while the app is open. Each new scheduled or manual workspace snapshot is restored to an isolated temporary database and checked before it replaces older copies. Allow disk space for the temporary copy.
- Use **Workspace → Back up and restore** to create a snapshot. **Verify and compare** shows changes for the open book. Restore one scene’s text, recover deleted scene text into the first chapter, or restore the project. Restoring creates a safety copy. If live media is missing, a verified project backup can repair it. The safety copy is made even if files are missing. A project restore preserves account settings and shared Codex entries.
- **Workspace → Recovery drafts** lists interrupted edits. Compare the draft scene by scene before deciding. Recover a draft into a new project if its original project is gone. You can also save a JSON copy or discard it. Linked media may be unavailable.
- A portable backup does not include earlier revisions, account information or the separate desktop worker queue. Workspace database copies, recovery drafts and working files remain unencrypted by the app. Protect their folders with OS permissions and disk encryption. See the [privacy policy](../PRIVACY.md).

## Local settings and troubleshooting

![Desktop startup, recovery and update controls](desktop-settings.png)

**Change folders.** In **Settings → Desktop**, choose a private parent directory. On restart Desktop uses a separate `ScriptOrchard` subfolder. This leaves your earlier workspace untouched. Transfer projects by portable file or choose the default on restart. Avoid shared or actively synchronized directories. If a custom drive is unavailable, reconnect it or choose the default location.

**Updates.** Desktop checks public GitHub releases at startup and once a day while open. Disable automatic checks under **Desktop** or use **Check for updates**. Release candidates are offered only to people who already use one. Downloads require the expected package name, size and GitHub SHA-256 digest. A build with an update key also requires a valid signature, and **Settings → Desktop** says when a build has none. Staging artifacts are excluded. When both releases have verified installer assets, Windows and AppImage users can choose **Install update on exit**. After a successful upgrade, check for updates to download the previous release for rollback while its verified asset is available. The AppImage also keeps the most recent previous binary. Use your package manager for DEB, RPM and Flatpak. Before opening an existing database under a new version, Desktop keeps a SQLite safety snapshot in the workspace’s `upgrades` folder. Changing the application version does not restore older data. Keep an encrypted workspace archive before upgrading.

**Slow start.** Desktop waits as long as its workspace is working and shows a small window meanwhile. After an update, a large workspace on a slow disk can take several minutes. **Quit** there is safe. The next start continues.

**Spelling in other fields.** Scenes use the dictionaries that are part of Script Orchard. For titles, notes and other fields on Windows and Linux, Desktop downloads nothing by itself. Choose **Workspace → Spelling in other fields…** to allow a dictionary from Google’s servers.

**Diagnostics.** After a failure, reopen the app and use **Export local diagnostics**. Review the JSON before sharing it. It contains platform and runtime versions with recent startup, backend or renderer failure categories and times. Nothing is submitted automatically.

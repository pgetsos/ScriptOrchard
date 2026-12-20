# Script Orchard

Script Orchard is a self-hosted writing studio for novels, screenplays and narrative games. Write in your browser, keep characters and locations linked to the manuscript, and play through branching conversations. Work alone or invite a small team. AI features are optional.

[Desktop preview](#standalone-desktop-preview) · [Install with Docker](#install-with-docker) · [Run from source](#run-from-source) · [Download a release](https://github.com/pgetsos/ScriptOrchard/releases/latest) · [Writing guide](GUIDE.md) · [Changelog](CHANGELOG.md)

<details>
<summary>Why I built Script Orchard and how I used AI to generate 100% of the app</summary>

I created this app as an open-source alternative to NovelCrafter. I have been using NovelCrafter for the past 2 years for a video game script I am writing, and I was looking for a way to move away from the subscription fees for my pretty basic needs. Unfortunately I found nothing that would let me write the script, keep the characters and locations organized together as in the Codex, and use an AI model for some basic routine work such as summarize the acts/chapters on the go, give me small ideas for re-writing a phrase or checking the consistency of a character's actions based on past chapters.

So, taking advantage of a free trial of Codex and Astra 6.3, I created this app in about 24 hours. Basically started as a clone of Novelcrafter and then expanded to accommodate my (video game) needs better. The app is 100% AI generated, although with carefully selected prompts to avoid as much as possible creating a classic AI-slop mess. Despite being a software engineer, juggling between a daily job, a family of 3 and the actual video game in my spare time, I would never have the time to actually create something like that on my own. I know many people want to avoid AI-made applications and that is why I want to make it very clear from the start.

I am fully open for comments, issues, critique or improvements. Also open to your PRs if they add meaningful features to the app and are properly tested.

</details>

## Explore the workspace

Choose **Open sample project** in a new workspace or **Projects → Create sample project** at any time. *The Lantern Tide* opens as a separate project with five scenes, a linked Codex and a playable conversation.

### Write a scene

Start with **Manuscript → A Letter at Dusk**. Switch from **Outline** to **References** to look up a character without leaving the scene. The bottom bar shows your word count, reading time and progress toward your daily goal. Use **More → Find and replace** to revise the scene or **Review → Find and replace** to [search the whole project](GUIDE.md#write-and-review).

![The opening scene of The Lantern Tide with both chapters expanded in the outline and a daily goal of 500 words](docs/manuscript.png)

### Follow a character

Open **Codex → Mara Vale → Appearances** to see where Mara appears. Select a scene to jump back into the manuscript, or choose **Open in Game** to find her dialogue. [Type @ in a scene](GUIDE.md#mention-a-codex-entry) to link a character, place or object by name or alias.

![Mara Vale’s Codex entry showing five scenes and her dialogue at North Quay](docs/codex.png)

### Play a conversation

In **Game → Write → Dialogue**, open **North Quay**. Ask who left the box or take it without a word. Switch to **Design → Flowchart** to see where the paths meet, then choose **Play from here** to try a different route. [Write your own conversation](GUIDE.md#write-a-conversation) or [connect a Godot project](GUIDE.md#godot-projects).

![North Quay dialogue flowchart showing two choices, a shared turn and two endings](docs/flowchart.png)

Press **Ctrl+K** (**Cmd+K** on Mac) to find a scene, Codex entry, dialogue line or setting. Copy the page address to share that view with another writer who has access to the project.

## What you can do

- **Plan a book.** Arrange scene cards into chapters and acts. Follow plot threads, track pacing and see where a setup still needs a payoff.
- **Write and revise.** Keep two scenes open side by side, save alternate drafts and compare revisions. Review spelling, repeated phrases and continuity.
- **Build a story bible.** Keep character portraits, relationships, locations and lore in the Codex. Pin places on maps, trace timelines and share entries across books in a series.
- **Work with other writers.** Edit together, comment on passages and accept or reject tracked changes. Give readers view-only access.
- **Deliver game dialogue.** Review translated CSV files before importing them. Use **Game → Deliver → Export** for game JSON with separate voice recordings, dialogue CSV or a Godot 4 add-on.
- **Plan cutscenes.** Turn scenes and branching conversations into [storyboard JSON](docs/storyboard-v1.md). Refresh dialogue in a staged copy while preserving camera work, timing and routes.
- **Write on a phone.** Open the workspace over HTTPS and choose **More → Install Script Orchard**. [Capture ideas and keep an encrypted offline draft](GUIDE.md#on-a-phone).
- **Bring your work with you.** Import NovelCrafter Markdown archives, Word documents and Fountain screenplays. Export your manuscript or save a project backup.

## Upgrading from 0.9.1

Back up the workspace under **Settings → Workspace → Server backups** before updating. The first start compresses revision history and moves embedded media into separate storage. Large projects can take several minutes. Keep the [pre-upgrade database copy](OPERATIONS.md#storage-and-access) if you need to return to the previous version.

## Standalone Desktop preview

### Writing only or writing and games

On first opening a workspace, choose **Writing only** for a manuscript-focused layout or **Writing and games** for the full toolset. Change this under **Settings → Appearance → Show game tools**. The choice follows your account across projects on that installation, including hosted workspaces. Other writers can choose independently. Hiding game tools leaves branching dialogue, quests and game assets in the project and its backups.

### Preview 3 on staging

Preview 3 is a test build for Windows and Linux x64. The [desktop workflow](https://github.com/pgetsos/ScriptOrchard/actions/workflows/desktop.yml) produces standalone-Windows and standalone-Linux artifacts. Install only one format at a time. The current public preview is still Preview 1.

**Before testing an upgrade**, quit Preview 1 and make a private copy of the entire local folder, including `owner-password.txt`. Preview 3 uses the same workspace and automatically replaces that file with a protected key. Keep the original backup if you plan to return to Preview 1.

- **Resume work** — The app remembers your window and last project. Under **Settings → Desktop**, choose to continue that project, open the project list or start with the original project. **File → Recent projects** lists other recently opened projects. The newest draft for an available project opens first. In **Workspace → Recovery drafts**, you can recover a missing project as a new project, export the draft as JSON or discard it. Media stored only in the missing project may be unavailable.
- **Import and export** — Drop one DOCX, Markdown ZIP, Fountain or JSON project file into the desktop editor to preview it. **File → Export manuscript** saves Word, PDF, EPUB or Markdown. **Workspace → Back up now** saves a full snapshot before you make changes, and **Show backup folder** opens the current destination.
- **Unlock** — Open the app with your system sign-in. If the desktop keyring is unavailable, choose a startup passphrase. Manage two-step sign-in under **Settings → Desktop**. If you use your last recovery code, replace the lost authenticator there before closing the app. Use **Settings → Desktop** to manage the passphrase and save a recovery key somewhere private. A passphrase protects the workspace key and saved provider credentials. It does not encrypt manuscripts or backup files.
- **Write** — Use **File → Projects**, **Import**, **Save**, **Save a copy** or **Export**. Imports open a comparison before replacing the current project. Save a copy checks the portable JSON against the import limits. For larger projects or media, use **Workspace → Back up and restore → Create backup**. After an interruption, choose whether to recover the last recorded draft as a new revision, save a copy or discard it.
- **Back up** — In **Settings → Workspace**, select an hourly or daily schedule, a retention count and optionally a location. Reopen the app to apply changes. Backups run while the app is open. Each workspace has a separate folder inside **Script Orchard Backups** at the selected location. Earlier unscoped copies remain in place and are excluded from automatic cleanup. Use **Back up and restore** to make a snapshot or recover the current project. Restore creates a safety copy first.
- **Move computers** — Quit the app, copy the complete local folder found under **Workspace → Show local files** and bring the recovery key separately. If the new system cannot open the protected key, select the recovery file when prompted. Keep the old copy until you have checked your projects.

### Preview 1 downloads

[Download Desktop 0.10.0 Preview 1](https://github.com/pgetsos/ScriptOrchard/releases/tag/desktop-v0.10.0-preview.1) to write on one computer. The Electron window runs the editor with a local workspace and built-in integrations. You can start writing without installing Node.js, Docker or a separate Bridge. Optional subscription features still need their respective command-line tools. For a workspace shared across devices, [run a server](#install-with-docker).

Choose **one** x64 download. These preview packages are unsigned. Compare the SHA-256 hash with the preview's `SHA256SUMS` before installing.

- **Windows** — Run the Desktop `-Setup.exe` installer, then open **Script Orchard Desktop** from Start.
- **Debian or Ubuntu** — Run `sudo apt install ./script-orchard-desktop_0.10.0.preview.1_amd64.deb` and launch **Script Orchard Desktop** from the applications menu.
- **Linux AppImage** — Run `chmod +x ScriptOrchard-Desktop-0.10.0-preview.1-linux-x64.AppImage`, then `./ScriptOrchard-Desktop-0.10.0-preview.1-linux-x64.AppImage`. If FUSE is unavailable, append `--appimage-extract-and-run`. Keep the Chromium sandbox enabled.

On Ubuntu with restricted user namespaces, choose the DEB. It includes an AppArmor profile for the installed editor. The portable AppImage needs a system that allows Chromium to create its sandbox.

The first launch signs you in as owner. If asked to sign in again, leave the username blank and use **Workspace → Locate owner password**. The password file is plain text. Anyone who can read it can access the workspace. Keep your operating system account and backups private.

**Workspace → Show local files** opens the data directory. Before updating manually, close the app and back up that entire directory, including `owner-password.txt`. The preview starts with a separate workspace and does not sync an existing server. Try it with a copy of your work.

## Install with Docker

**Docker Hub** · [hub.docker.com/r/pgetsos/script-orchard](https://hub.docker.com/r/pgetsos/script-orchard) · [Available versions](https://hub.docker.com/r/pgetsos/script-orchard/tags)

Use Docker on Linux x86-64 or Docker Desktop with Linux containers. Both options below download the prebuilt server and editor. Choose one and replace the example version with the Docker Hub tag you want to install.

In a new folder, create a private `.env` file. On one line, type `WRITER_PASSWORD=` followed by a unique, randomly generated password of at least 16 letters and digits. Open a terminal in that folder.

### Option 1 — Docker Compose

Save this as `compose.yaml` beside `.env`.

```yaml
services:
  writer:
    image: pgetsos/script-orchard:0.10.0
    restart: unless-stopped
    init: true
    env_file: .env
    ports:
      - "127.0.0.1:3017:3000"
    volumes:
      - projects:/data
    read_only: true
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]

volumes:
  projects:
    name: script-orchard-data
```

Start the workspace with the following command.

```sh
docker compose up -d
```

To stop it and keep your projects, run `docker compose down` without `-v`.

### Option 2 — Docker CLI

Run this command from the folder containing `.env`.

```sh
docker run -d --init --name script-orchard --restart unless-stopped --env-file .env -p 127.0.0.1:3017:3000 -v script-orchard-data:/data --read-only --cap-drop=ALL --security-opt=no-new-privileges pgetsos/script-orchard:0.10.0
```

### Sign in

Open [Script Orchard](http://127.0.0.1:3017). Leave **Username** blank and enter the password you set in `.env`.

Your projects live in the `script-orchard-data` Docker volume. Keep it when updating and make a backup under **Settings → Workspace → Server backups** first. For access from another computer, see [server setup](OPERATIONS.md#storage-and-access).

## Run from source

Install Node.js 24.13 or later and npm. Clone this repository or extract the source ZIP from [Releases](https://github.com/pgetsos/ScriptOrchard/releases/latest). In the folder containing `package.json`, run the following commands.

```sh
npm ci
npm run setup
npm run build
npm start
```

Open [the local editor](http://127.0.0.1:3000). Leave **Username** blank and use the `WRITER_PASSWORD` generated in `.env`. Run `npm start` to reopen the app. This installation stores your work in `data/writer.sqlite`.

## Optional AI and Desktop Bridge

Use [Ollama](OPERATIONS.md#local-models) for local models, an [OpenAI-compatible API](OPERATIONS.md#openai-compatible-endpoints) such as LM Studio, llama.cpp, vLLM or OpenRouter, or connect a ChatGPT or Claude subscription with [Desktop Bridge](packaging/BRIDGE.md). The bridge runs the signed-in Codex or Claude Code CLI on your computer. It can also sync a local Godot project.

Open **Settings → AI → Connect AI** to configure a provider. The request meter estimates how many tokens the prompt and selected context will use before you send them.

- **On the bridge computer**, choose **Open workspace** from the tray and sign in as owner.
- **On a phone, another computer or the server website**, [pair the bridge over SSH](OPERATIONS.md#pair-a-computer-for-remote-ai) once. Keep the computer awake and the bridge running. Use the regular workspace address, sign in as owner and choose **Assistant → Refresh models**. Keep the bridge port private.

[Review what goes to the provider](GUIDE.md#ai-and-subscriptions) before generating. Subscription usage limits apply.

**Windows x64** · Download the `-Setup.exe` from [Releases](https://github.com/pgetsos/ScriptOrchard/releases/latest). Choose a server and optionally start the bridge at sign-in. Open the workspace from the system tray.

**openSUSE and RHEL x86-64** · Download the latest signed `.rpm`, its `.rpm.sha256` checksum and `.rpm.pub.asc` public key from [Releases](https://github.com/pgetsos/ScriptOrchard/releases/latest). [Verify and install with Zypper or DNF](packaging/BRIDGE.md#opensuse-and-rhel-x86-64), then open **Script Orchard Desktop Bridge** from the applications menu.

**Debian and other Linux distributions** · Download the Bridge DEB or AppImage and its matching `.sha256` file from [Releases](https://github.com/pgetsos/ScriptOrchard/releases/latest). [Verify and run the Bridge](packaging/BRIDGE.md#debian-and-appimage-x86-64) to connect to your server.

**Portable** · Choose the Windows x64 ZIP or Linux x64 tarball instead. See [Desktop Bridge setup](packaging/BRIDGE.md) for launch instructions, SSH, provider sign-ins and updates.

## Code signing policy

The Windows downloads for v0.10.0 are unsigned. We have submitted our application to the SignPath Foundation and are awaiting review. See the [Code signing policy](CODE_SIGNING.md) for release responsibilities and verification, and the [Privacy policy](PRIVACY.md) for storage, update checks and optional AI connections.

## Documentation

[Writing and game design](GUIDE.md) · [Game roadmap](docs/game-roadmap.md) · [Hosting and backups](OPERATIONS.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## License

Script Orchard and its Godot add-on are licensed under [AGPL-3.0-only](LICENSE). Your writing, game data and artwork remain yours.

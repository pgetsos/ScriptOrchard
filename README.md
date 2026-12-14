# Script Orchard

A self-hosted workspace for writing game scripts, branching dialogue and long-form fiction. Draft scenes, maintain a story bible, test choices and export game data from the same project. AI is optional. The default install includes no AI model or subscription CLI.

## Download a release

Script Orchard uses the existing NovelWriter repository, archive names and data directories for upgrade compatibility.

From **Releases**, choose the matching version for your server and bridge. Compare each download with `SHA256SUMS`. You can use the editor without a bridge.

| Download | Use |
| --- | --- |
| Docker image for Linux amd64 | Load the prebuilt server image using Docker on Linux or Docker Desktop with Linux containers. |
| Windows x64 bridge ZIP | Extract it and double-click `ScriptOrchard.exe`. |
| Linux x64 bridge tarball | Extract it and run `./novelwriter-bridge.sh`. |
| Source ZIP | Build from source using the steps below. |

The portable bridges include Node.js and connect to a running workspace on loopback port 3017 by default. See [running the bridge](packaging/BRIDGE.md) for SSH, subscription tools and Godot. See [using release images](OPERATIONS.md#docker-release-image) for the Docker commands.

## Start locally

Use Node.js 24.13 or later and npm. From the directory containing `package.json`, run

```sh
npm ci
npm run setup
npm run build
npm start
```

Open [Script Orchard](http://127.0.0.1:3000). Leave **Username** blank for the owner. Use the value of `WRITER_PASSWORD` in the generated `.env` file. Keep that file private. Setup preserves an existing password. Run `npm start` to reopen the app later.

## Run with Docker Compose

On a Unix-like host with Docker Compose, run `sh start.sh`. Alternatively, use `npm run setup` followed by `docker compose up -d --build writer`. Open [the Compose workspace](http://127.0.0.1:3017) and use the password in `.env`. Stop with `docker compose down`. Keep the named volume and the same Compose project name when updating.

## Start writing

1. Click the project title to name your project. Add scenes with the plus button beside **Outline**.
2. Build your **Codex** of characters, locations and lore. Use **World** for timelines, maps and character arcs.
3. Use **Game** to write conversations, add choices and test conditions. Download JSON, CSV or the Godot 4 add-on from **Game → Export**.
4. Use **Export** in the header to import a NovelCrafter Markdown ZIP, DOCX, Fountain or project JSON. Preview the import before replacing the current project.

[Writing, collaboration and Godot guide](GUIDE.md) · [Server, bridge and backups](OPERATIONS.md) · [Contributing](CONTRIBUTING.md) · [Reporting security issues](SECURITY.md)

## What stays on your machine

The Node installation stores projects, account settings and media in `data/writer.sqlite`. Compose uses a named volume. The JSON export contains one project and references to its media. Use **Settings → Server backups** for the database, including original images and revision history. Keep a separate copy of the database before upgrading.

By default, start with a blank project. For a first-boot import, provide a Markdown ZIP using `SEED_PATH` on Node or `import/project.zip` with Compose. A seed is read only when creating the first revision. You can also use the import dialog after signing in.

**Optional AI** runs through Ollama or the local bridge. Provider requests may send selected project text and story context to the service you choose. Read the [connection guide](OPERATIONS.md#optional-ai) before enabling automated jobs. A connected model is unnecessary for writing, planning, collaboration, exports and manual prompts.

## Project status

Designed for individual writers and small trusted teams. The editor supports English spelling and common grammar checks. Use HTTPS or loopback for encrypted offline drafts. The portable bridge supports Windows x64 and Linux x64. The Windows and Linux tray menus show server and provider status, offer settings and support verified release updates. See the [update guide](packaging/BRIDGE.md#tray-and-updates) for Linux desktop dependencies and headless use. See the [contributor guide](CONTRIBUTING.md) for tests and release checks.

## License and source

Script Orchard is licensed under the [GNU Affero General Public License, version 3 only](LICENSE). This includes the Godot runtime and add-on. Your manuscripts, story data and artwork remain yours. Third-party dependencies and optional tools retain their own licenses.

Signed-in writers can download the application source from **Source code** in the sidebar or **Settings**. The build packages the files in [source-files.json](source-files.json) and excludes user data, private configuration, credentials and Git history. When distributing a modified version, keep the corresponding source available to its users.

# Script Orchard

Script Orchard is a self-hosted writing studio for novelists, screenwriters and narrative designers. Plan a series, write a chapter or play through a branching conversation in your browser. Work alone or invite a small team. AI is optional.

## What you can do

- **Plan a book.** Arrange scene cards into chapters and acts. Follow plot threads, track pacing and see where a setup still needs a payoff.
- **Write and revise.** Keep two scenes open side by side, save alternate drafts and compare revisions. Review spelling, repeated phrases and continuity.
- **Build a story bible.** Keep character portraits, relationships, locations and lore in the Codex. Pin places on maps, trace timelines and share entries across books in a series.
- **Work with other writers.** Edit together, comment on passages and accept or reject tracked changes. Give readers view-only access.
- **Write interactive fiction.** Connect dialogue choices to conditions and consequences. Test paths in the simulator, then export JSON, CSV or a Godot 4 add-on.
- **Bring your work with you.** Import NovelCrafter Markdown archives, Word documents and Fountain screenplays. Export your manuscript or save a project backup.

[Explore the writing tools](GUIDE.md) · [Download the latest release](https://github.com/pgetsos/ScriptOrchard/releases/latest)

## Install with Docker

Use Docker on Linux x86-64 or Docker Desktop with Linux containers. The [Docker Hub image](https://hub.docker.com/r/pgetsos/script-orchard) includes the server and editor.

1. In a new folder, create a file named `.env`. Type `WRITER_PASSWORD=` followed by a unique, randomly generated password of at least 16 characters on the same line. Keep this file private.
2. Open a terminal in that folder and run the following command.

```sh
docker run -d --name script-orchard --restart unless-stopped --env-file .env -p 127.0.0.1:3017:3000 -v script-orchard-data:/data --read-only --cap-drop=ALL --security-opt=no-new-privileges pgetsos/script-orchard:0.7.2
```

Open [Script Orchard](http://127.0.0.1:3017). Leave **Username** blank and enter the password you set in `.env`.

Your projects live in the `script-orchard-data` Docker volume. Keep it when updating and make a backup under **Settings → Server backups** first. For access from another computer, see [server setup](OPERATIONS.md#storage-and-access).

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

Connect [Ollama](OPERATIONS.md#local-models) for local AI, or use the [Desktop Bridge for Windows and Linux](packaging/BRIDGE.md) to connect Codex, Claude Code or a local Godot project. Cloud providers may receive the text and story context you select.

## Documentation

[Writing and game design](GUIDE.md) · [Hosting and backups](OPERATIONS.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## License

Script Orchard and its Godot add-on are licensed under [AGPL-3.0-only](LICENSE). Your writing, game data and artwork remain yours.

# Script Orchard

Script Orchard is a self-hosted writing app for game scripts, branching dialogue and fiction. Write solo or with a small team in your browser. You can use the full editor without an AI model or subscription.

- Organize scenes into chapters and keep character notes, locations and lore in the Codex.
- Write dialogue, set conditions and play through choices before putting them in your game.
- Import a NovelCrafter Markdown ZIP or Word document. Export game data as JSON or CSV, or use the Godot 4 add-on.

## Install with Docker

Use Docker on Linux x86-64 or Docker Desktop with Linux containers. The [Docker Hub image](https://hub.docker.com/r/pgetsos/script-orchard) includes the server and editor.

1. In a new folder, create a file named `.env`. Type `WRITER_PASSWORD=` followed by a unique, randomly generated password of at least 16 characters on the same line. Keep this file private.
2. Open a terminal in that folder and run the following command.

```sh
docker run -d --name novelwriter --restart unless-stopped --env-file .env -p 127.0.0.1:3017:3000 -v novelwriter-data:/data --read-only --cap-drop=ALL --security-opt=no-new-privileges pgetsos/script-orchard:0.7.1
```

Open [Script Orchard](http://127.0.0.1:3017). Leave **Username** blank and enter the password you set in `.env`.

Your projects live in the `novelwriter-data` Docker volume. Keep it when updating and make a backup under **Settings → Server backups** first. For access from another computer, see [server setup](OPERATIONS.md#storage-and-access).

## Run from source

Install Node.js 24.13 or later and npm. Clone this repository or extract the source ZIP from [Releases](https://github.com/pgetsos/NovelWriter/releases/latest). In the folder containing `package.json`, run the following commands.

```sh
npm ci
npm run setup
npm run build
npm start
```

Open [the local editor](http://127.0.0.1:3000). Leave **Username** blank and use the `WRITER_PASSWORD` generated in `.env`. Run `npm start` to reopen the app. This installation stores your work in `data/writer.sqlite`.

## Optional AI and desktop bridge

Connect [Ollama](OPERATIONS.md#local-models) for local AI, or use the [Windows or Linux bridge](packaging/BRIDGE.md) to connect Codex, Claude Code or a local Godot project. Cloud providers may receive the text and story context you select.

## Documentation

[Writing and game design](GUIDE.md) · [Hosting and backups](OPERATIONS.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## License

Script Orchard and its Godot add-on are licensed under [AGPL-3.0-only](LICENSE). Your writing, game data and artwork remain yours.

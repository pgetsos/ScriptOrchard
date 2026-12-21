# Changelog

## 0.12.0

- Proofread multilingual scenes in English, Greek, French, German, Spanish, Italian, Portuguese and Dutch. Let the editor detect each paragraph’s language or choose languages for the project.
- Add invented words to your personal or shared project dictionary. Proofreading also recognises Codex names and aliases.
- Add, rename, reorder and merge Codex categories. Customise the assistant’s starter prompts for your writing.
- Move and resize the sidebar and assistant, drag scene tabs to reorder them and adjust the split between two open documents.

**Upgrading** — Back up your workspace before updating. See the [server upgrade guide](OPERATIONS.md#storage-and-access). For the standalone Windows and Linux app, see [Desktop 1.0 RC2](https://github.com/pgetsos/ScriptOrchard/releases/tag/desktop-v1.0.0-rc.2).

## 0.11.0

- Choose Novelist, Screenwriter or Game writer on first sign-in. Set a different preset for a single project without changing anyone else's workspace or deleting game data.
- Start from a novel, screenplay, game or blank template. Return to recent projects with your open scenes, cursor and scroll position restored.
- Customize writing shortcuts, spacing, focus highlighting and autosave. Screenwriters get scene cues, a runtime estimate and screenplay PDF export.
- Move a project with its media in a portable `.scriptorchard` file, optionally protected by a passphrase.
- Check backup health, compare snapshots and restore a single scene or a whole project with a safety copy. Co-writing also handles delayed save responses more reliably.

**Upgrading** — Back up your workspace before updating. See the [server upgrade guide](OPERATIONS.md#storage-and-access). The server and Desktop Bridge downloads are for hosted use. For the full local application, see [Desktop 1.0 RC1](https://github.com/pgetsos/ScriptOrchard/releases/tag/desktop-v1.0.0-rc.1).

## 0.10.0

- Set writing goals, find and replace across a project, and share links to specific scenes or workspace pages.
- Background saves preserve your selection. If the editor detects a server rollback, it pauses syncing so you can compare your draft with the restored version.
- Export dialogue with separate voice recordings for Godot and review translations before importing them from CSV.
- Connect an OpenAI-compatible service from Settings and see an estimated token count before sending a request.
- Daily backups are now on by default. Revision history takes less space by compressing text and storing shared media once per project.

**Before upgrading from 0.9.1**, back up your workspace. The first start converts existing revisions and can take several minutes. Keep the [pre-upgrade database copy](OPERATIONS.md#storage-and-access) if you need to return to the previous version.

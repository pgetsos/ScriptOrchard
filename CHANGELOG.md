# Changelog

## 1.0.1

- Imports and exports run in a process of their own. A file that needs too much memory is refused with a clear message, and everyone else goes on working.
- In Safari, the keyboard focus stays on the button you used when the server answers at once.
- The Docker image, Desktop and Desktop Bridge run on Node.js 26. To run Script Orchard from its source, install Node.js 26.13 or later.
- On Linux, Node.js 26 needs the system library `libatomic`. The DEB and RPM packages install it. For an AppImage or a portable archive that doesn’t start, install `libatomic1` on Debian, Ubuntu or openSUSE, or `libatomic` on Fedora and RHEL.
- The Docker image is available for ARM computers too.

**Upgrading** — Coming from 1.0.0, the database stays as it is. From an older version, back up your workspace first and read the [upgrade notes for 1.0.0](CHANGELOG.md#100). For the standalone Windows and Linux app, see [Desktop 1.0.1](https://github.com/pgetsos/ScriptOrchard/releases/tag/desktop-v1.0.1).

## 1.0.0

- Use Script Orchard in Greek. Choose the language under **Settings → Appearance**. It applies to your account and leaves projects as they are.

### Writing

- Add pictures with captions and footnotes to scenes, and find English synonyms without leaving the text.
- Listen to a chapter or a selection, with the voices of your browser or system.
- Write in sprints and see your own streaks, days and words on a page that only you can open.
- Keep writing when the connection drops. Changes save by themselves once the server answers.
- Find, replace and rename across the whole project, with one Undo.
- Review every tracked change, including paragraphs and formatting, one by one or together.
- Set the language of a manuscript. Paragraphs in Hebrew or Arabic and English can take turns.
- Change every shortcut. They work by letter on any keyboard layout.
- Undo moves in the outline, on boards and in the hierarchy, and press F8 for the last five messages.
- Place and move map pins with the keyboard, and sort timeline events by date.

### Working together

- Invite people by link or email as co-owners, editors, commenters or viewers of each project.
- Send beta readers a link to a calm reading page, for the whole book or some chapters. They need no account.
- Reply to comments, filter them and see what is new.
- Edits by several writers now merge sentence by sentence. When two people change the same one, both versions stay until you choose.
- Readers receive only the text they are meant to read.

### Games

- Open games with thousands of lines quickly, and search long menus.
- Check routes across conversations. The report says when something could not be decided.
- Send dialogue to translators as XLIFF, PO or Excel and review it when it comes back.
- Export to Ink, Yarn Spinner and Twine, add Twine stories to a game and restore a game from its Game JSON.
- Preview: export to Unity and Unreal. These files have not been tried inside the engines yet.
- Choose a Godot project folder in Desktop. Sync changes nothing when a recording can’t be read, and names the line.

### Import and export

- Export e-books, paperbacks, standard manuscripts and screenplays from presets. Choose chapters, fonts, page size, a cover and pages before and after the story, with a preview.
- PDF books have contents and bookmarks, and show Greek, Cyrillic, Hebrew, Arabic, Thai, Chinese, Japanese and Korean text.
- Export to Final Draft, plain text or one Markdown file for each chapter.
- Import Scrivener projects, Final Draft scripts, rich text, Markdown and plain text. See what a file holds first, and add it to the open project if you like.
- Word files keep their chapters, lists, tables, footnotes, comments and pictures when you import them.

### AI

- Continue, retry or regenerate a reply that ends early, and go back to the last five answers.
- The plot check goes on while you write and reads only what changed.
- Decide whether editors may use AI, set a daily limit and see the usage. Desktop Bridge can count, limit or pause subscription prompts.

### Hosting

- Sign in with a passkey, see your signed-in devices and sign out any of them.
- See storage, media, backups and devices on a new Server page.
- Send encrypted backups to S3 or WebDAV storage and restore them with one command.
- Connect other programs with [access tokens](docs/api.md), [webhooks](docs/webhooks.md) and metrics.
- Saved secrets are encrypted, unused devices are signed out after 14 days and limits keep one person from slowing the server for others.

### Everything else

- Large projects open and save faster, and their history takes less space.
- One damaged version no longer keeps a project from opening. History shows which one it is.
- Pages work better with the keyboard, on touch screens and with high contrast. If one page fails, the rest keep working.
- Dates, numbers and plurals follow the language of the interface.

### Fixed

- Redo with nothing left to redo no longer takes words away, and Undo in a shared draft no longer empties it.
- Undo and Redo no longer remove what somebody else wrote between your own words. They say so and leave the text as it is.
- Spaces and tabs stay as you typed them, also while someone else writes in the same scene.
- Letters typed right after opening the search no longer land in the text.
- Recovering from the trash, deciding between versions, undoing an import and restoring one scene no longer remove newer writing or stop saving.
- Turning points and knowledge in linked projects stay when an entry is unshared, deleted or shared again.
- One save with a wrong clock no longer thins the version history.
- Backups no longer stop when a picture or recording is missing. Settings name what is missing.
- New backups are kept when older ones carry a date in the future.
- An interrupted upgrade no longer leaves an incomplete copy under the name of a complete one.
- When two people edit at once, a paragraph that one of them continued is no longer mistaken for the one before it.
- Saves that failed when a linked project had a private copy of a shared Codex entry work again.

**Upgrading** — Back up your workspace before updating. The first start changes the database, and older releases can’t open it afterwards. For the standalone Windows and Linux app, see [Desktop 1.0](https://github.com/pgetsos/ScriptOrchard/releases/tag/desktop-v1.0.0). See the [server upgrade guide](OPERATIONS.md#storage-and-access). Delete backups from before the upgrade once you no longer need them, because they hold authenticator secrets without encryption. Behind a proxy, set [`TRUST_PROXY` and `PUBLIC_URL`](OPERATIONS.md#storage-and-access).

Some things behave differently:

- Readers no longer receive notes, comments, chats and history. People who may comment see all open comments.
- Co-owners can rename and delete the projects they run.
- Two changes to one sentence now ask which one to keep.
- Word files no longer include scene titles unless you turn on **Scene titles**.
- **Restore current scene only** keeps drafts, comments and prerequisites as they are.
- A new password from the owner removes the passkeys of that account.
- Shortcuts with Ctrl+Alt rest while a dialog is open.
- The source Compose files limit the workspace to 4 GB of memory, and `compose.desktop.yaml` keeps daily backups on a volume of their own. Older copies stay in the data volume.
- After you restore a backup on another server, off-site copies and webhooks wait until the owner saves them again.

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

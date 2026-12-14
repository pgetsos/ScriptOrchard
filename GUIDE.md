# Writing and game design

[Installation](README.md) · [Server and bridge setup](OPERATIONS.md)

## Mention a Codex entry

In the manuscript, type **@** at the start of a line or after a space. Type part of a name or alias, then click or tap a result. With the keyboard, use **↑** and **↓** to move, **Enter** or **Tab** to insert, and **Escape** to keep typing literal text.

For example, give Mira Vale the alias *Scout* in Codex. Type `@sco` and choose **Mira Vale**. The editor inserts her name as a link. The @ and the search text disappear. Click the name in the manuscript to open her entry. Locations, objects and other Codex categories work the same way. You can also insert links in the split editor and Co-write.

For automatic highlighting of names you type normally, enable **Settings → Highlight Codex references in scenes**. Explicit links made with @ work with that setting off.

## Write a conversation

Open **Game → Dialogue** (on a phone, start in **More → Game**). Use **New dialogue** once per conversation.

1. In **Speaker**, start typing a name or alias from Codex Characters, or enter a new name. Pick Nell and put “Did you bring the key?” in **Spoken line**.
2. Select **Add next line**. Enter Ivo as the speaker and “Which one?” as the line.
3. Select **Add next line** again. The editor suggests Nell for the return turn. Keep or change the speaker and enter “The one from the harbour.”
4. Choose **Play from start**, then **Continue** to step through the exchange.

**Add next line** creates a **Continue** link. If the current line already has a destination, follow its link to reach the next line. At a decision point, choose **Add choice**, enter a **Player response** and choose **Create reply for** that response. Write the reply, then return to the decision point to add an alternative. Leave a line without a destination to end that path.

## On a phone

Sign in over HTTPS. In the bottom bar, **Write**, **Board** and **Codex** switch views. **More → Focus mode** opens the manuscript with fewer controls. Use **Format** to reveal writing tools. Selecting text brings up actions without shifting the manuscript.

- **Install** from **More → Install Script Orchard** or Settings. If the prompt is unavailable, use the browser’s **Install app** or **Add to Home screen** menu. On iPhone or iPad, use Safari’s **Share → Add to Home Screen**.
- **Capture** an idea or a dialogue fragment to save it to Snippets. Choose **Character** to create a Codex entry that appears in Speaker suggestions. Check the project name before saving. To build a playable exchange, open **More → Game**.
- **Share** selected text to the installed app on supported Android browsers. Review the capture and choose where to save it. If the app is missing from the share menu, copy the text into **Capture**.
- **Read** with **More → Read manuscript**. Adjust the theme and text size, then select a scene title to continue editing. The word count beneath the editor also opens reading options for a chapter or act.

### Offline drafts

While connected, open **Settings → Offline writing** on HTTPS or loopback. Enter a separate passphrase of at least 12 characters and choose **Enable offline writing**. Installation alone does not save a project offline.

1. Before closing a disconnected tab, wait for **Saved offline**. If the app says changes are not backed up, keep the tab open and download a copy.
2. Use **Open an offline copy** when disconnected, or **Resume saved copy** in Settings after signing in. Use the same browser, workspace address and account to sync.
3. If edits overlap, select **Download unsaved copy** and compare the versions. **Use latest** discards your draft. **Keep my draft** replaces the entire server version with your draft.
4. Wait for **Saved** before using **Remove offline copy**. Signing out leaves the encrypted copy on the device. Clearing site data removes it.

## Plan and write

Board cards show a text preview. Choose **Show more** or **Show less** to change how much you see. Use **Add summary** or **Edit summary**, then **Done** to return to the preview. Expanded summaries and resized text areas are remembered in this browser for this workspace address.

Open **Board** to search across scenes, summaries, labels, threads, cast and aliases. Combine a search with a status filter and switch between Chapters, Outline and Corkboard. Choose an outline row to edit it. Returning to Board keeps your filters until you clear them or reload the workspace.

Use **References** in the sidebar for a quick Codex or snippet lookup beside the current scene. Choose **Outline** to return to the scene list. On phones, **Format** expands the writing toolbar. Select the word count below the editor to read a chapter, act or the entire manuscript with estimated reading time. Select a scene title to continue editing it.

## Write and review

- **Manuscript → Co-write** opens a shared rich-text draft for the selected scene. Other editors open the same scene and click Co-write. Changes synchronize through Yjs and are saved separately on the server. Wait for In sync before closing. Publish draft saves the previous manuscript text in Drafts. If a separate edit arrives during publication, reopen the draft to reconcile it. This mode requires a live connection.
- Drag the dotted handle on the sidebar or assistant to either side. Drag the inside edge to resize. Reorder scene tabs by dragging and Shift-click a tab to open a second document. Drag the divider to resize both editors. **Proofread** checks English spelling and common grammar patterns on the workspace server. It skips Codex names and checks the first 60,000 characters per scene. Click a finding to select the phrase.
- **Drafts → Track changes** supports individual word edits or a whole-scene decision. Formatting-only changes use whole-scene review. **Projects → Compare branches** compares an accessible project and lets you copy changed scenes to alternate drafts. **Export** also imports and exports Fountain screenplays. Sections become acts and chapters. Scene headings, summaries and dialogue are retained as text. Use JSON and server snapshots for full-fidelity backups.
- **World → Maps** lets you upload PNG, WebP or JPEG maps and pin Codex locations. Original images up to 64 MiB are stored separately from project revisions. Portraits include a portable thumbnail. Original portrait files are project-specific. Map images and originals travel with server backups and new branches. Exported JSON contains image references. **Family** and **Politics** connect relatives and factions. **Arcs & pacing** plots tension and mood by scene, records turning points and tracks setups without a payoff.

- **Projects** creates a blank project or a sequel in the current universe. Link an entry in **Codex → Portrait, relationships and timeline**. Only marked entries synchronize between related projects. Unsharing or deleting one removes its shared copy in the other projects. Character progression and learned facts stay local. Imports and restores preserve the existing universe’s shared records. Only the owner can create projects and manage accounts.
- **Board** supports dragging scenes within and between chapters. Dropping on a card inserts before it. Dropping on the column appends. Moving the only scene leaves a blank scene behind. Open Scene details to assign cast, location, labels, beats and plot threads.
- **Review** shows scene and project counts, search and replace, missing references, conflicting fields and a script-level AI consistency check. History highlights manuscript and note changes. Use Word DOCX for exchanging prose. Title, Subtitle and Heading 1 through 3 identify the project, author, act, chapter and scene. Word conversion supports basic emphasis and text. Use JSON for lossless project backups. The Word importer skips images and complex layout.
- **Manuscript** supports a second editable scene, quoted comments, prompt presets and scene summaries. Comments anchor to matching text, and stay in the comments list after the text changes. Turn on automatic summaries per open scene for a local Ollama draft after an editing pause. The writer reviews the result. Add future reveals as Codex turning points and keep the base description spoiler-free. Selecting a full manuscript, chat history or explicit reference may include later story details.
- **Game** stores NPC lines, player choices, conditions, consequences and translations under stable IDs. State variables hold numbers, including character scores and flags. Quest prerequisites and rewards have descriptive text. Configure rules for executable requirements and rewards. Completing a quest requires all selected dependencies and conditions. Dialogue choices apply their effects first, followed by quest effects. The simulator starts at the selected line and keeps playthrough state separate from the script. Flowchart shows links and loops.
- **Game → Export** writes versioned JSON with lines, choices, variables and quests. Empty targets end the conversation. Translation keys are language codes. CSV flattens lines and choices with parent IDs, one column per language and JSON rule arrays. Formula-like cells are prefixed with an apostrophe for spreadsheets. Use JSON for exact source strings. **Suggest branches** sends the current game graph along with the configured scene context and only accepts known references.

### Other tools

- **Manuscript → More** offers continuation at the cursor, typewriter focus, alignment, highlights, superscripts and subscripts. Use History to compare revisions and restore the active scene independently. Export can also generate a reading copy in PDF or EPUB. Use JSON to preserve all editor data.
- **World** links dated events to scenes, displays relationships, groups locations and factions under parent entries, tracks plot threads and defines Codex templates. Add voice, knowledge and relationships in the expanded Codex details. Learned facts enter prompts starting at the selected scene.
- **Review** tracks net daily word changes in UTC. Search by meaning with the Ollama model `all-minilm`, or use the keyword fallback. Automatic plot checks run on local Ollama while Review is open and read the manuscript section by section with a rolling summary of earlier evidence. Check suggestions against the full script.
- **Writing assistant** supports a saved primary model and an optional fallback for each task. The fallback can receive the same prompt and selected writing. Replies stream as providers deliver them. The Codex CLI can deliver a full message at once. In revision tasks open **Review individual changes** to apply only selected edits. Use `{{project}}`, `{{chapter}}`, `{{scene}}`, `{{summary}}` and `{{selection}}` in saved prompts. Separate up to five steps with a line containing only `---`. Use `{{previous}}` for the preceding answer.
- **Game → Flowchart** lets you drag nodes by their grip or use the arrow keys. Select a response, then select its destination or end it. The quest dependency graph uses the same controls. Checks flag disconnected nodes, loops and incompatible numeric ranges. These checks do not prove every state is reachable. Play keeps visited IDs and up to 200 recent distinct completed paths in this browser.
- **Voice acting** stores direction, emotion, status and a short audio attachment per line. Each take is limited to 2 MiB. The total request limit is 32 MiB including encoded audio. Game JSON includes audio. AI branch suggestions omit audio. In Localization choose a language code, generate a draft and review it before accepting.
## AI and subscriptions

Sign in as the workspace owner. The **Codex** section is your story bible. **ChatGPT · Codex** in the model picker is the AI tool.

| Where you open the workspace | How to use your subscription |
| --- | --- |
| Computer running Desktop Bridge | Choose **Open workspace** from the tray. The default browser port is 3019. |
| Server website, LAN address or installed web app | [Pair your SSH bridge](OPERATIONS.md#pair-a-computer-for-remote-ai) once. Open the server address on your device. Prefer HTTPS. |

1. Keep the paired computer awake, connected and signed in to the provider. Open **Settings → Connect AI → Recheck**. On the website, look for **Paired computer via SSH**.
2. In **Assistant**, choose **Refresh models** and select **ChatGPT · Codex** or a Claude model. On a phone, **More → Workshop** also offers model selection.
3. For a first check, start a fresh chat with invented text. In **Context**, select **None**, clear references and uncheck **Include matching Codex entries** and **Include previous summary**. Type your instruction and choose **Use Codex or Claude manually** to preview the prompt before sending. **None** omits scene text. The project title, Codex entries marked for permanent inclusion, selected references and recent chat can still be present.
4. Ask for a short response, such as “Reply with only ORCHARD7”. Repeat with another provider and a different word. A successful response verifies generation. A connected status only confirms sign-in.

The web app needs a live connection for generation. Local Ollama, semantic search and direct Godot sync are separate from subscription pairing.

Choose a specialist or a custom profile, preview the current prompt and queue reviews, chapter revisions, summaries, Codex facts or translations. The playtester offers three player perspectives. Use **Game → Routes** for deterministic reachability checks. Generated changes require review. Enable automatic extraction only if you want to send edited scenes and completed chapters to the selected model after a pause. This preference is per browser, account and book. Automatic scheduling needs the page open. Once submitted, jobs keep running after the tab closes. The queue resumes interrupted work on restart, which can repeat a provider request.

**Workshop queues are separate.** A job started at the bridge address lives in the bridge’s private `assistant.sqlite`. A job started on the server website lives in the server database, even when the paired computer generates the answer. Return to the same queue to review the result. **Clear queue** deletes its saved jobs, prompts and results. The usage panel counts runs, successful completions, elapsed time and output characters for that worker.

Choose an installed model in Assistant, or select prose and choose **Edit selection**. Choose a prompt and press **Generate**. **Compare models** sends the same instruction and reference material to all selected providers. A cloud selection sends the included writing to that provider and uses the signed-in account. Review each result, edit it if needed, and accept, reject or save it to Snippets. Generated chat replies are stored in the workspace. At the bridge address, check **Connections and usage** for available ChatGPT windows and last response token counts. Claude does not always publish remaining allowance to the CLI. Check your account for limits and any paid overage settings.

### Chat in Assistant

Choose **New chat** for a fresh conversation, or use the conversation list to return to a saved thread. Selecting a starter puts the prompt in the message field for you to edit. Press **Enter** to send or **Shift+Enter** for a line break.

Your question appears immediately. The status shows the provider and elapsed time. Some models send partial text as they write. Codex may deliver the entire answer at once. **Stop** cancels the request and restores your prompt for editing. A failed request also keeps the prompt available. Completed exchanges are saved to Chats.

Choose **Expand chat** in the Assistant header to use the whole window. **Return to sidebar** or **Escape** brings the editor back. Switching layouts keeps the conversation, draft and any running reply. The browser remembers which layout you last used. Unsent drafts stay in the current session only.

Replies display Markdown headings, lists, emphasis, links, tables, quotations and code. To put a completed reply directly into the manuscript, place the cursor or select a passage in the editor. Under the reply, choose **Insert at cursor** or **Replace selection**. In split view the last active pane is the target. Undo once to reverse the insertion.

Choose **Copy reply** and paste normally into the manuscript or Co-write to keep the formatting. To reuse a passage, select it in the reply and copy normally. **Copy reply** sends the original Markdown to plain-text tools. Choose **Save as snippet** to keep the reply in your project.

### Manual prompts

Choose **Assistant → Context** and select the scope and references. Write your instruction and click **Use Codex or Claude manually**. Read the prepared prompt before copying it into another tool. Paste the result back to save it to the conversation. You can do this with no connected model.

## Godot projects

Download **Game → Export → Download add-on (.zip)** and extract it in the project root, or run `node install-godot.mjs ../your-game`. Enable Script Orchard in Godot project plugins. Choose **Project → Tools → Import Script Orchard story** and select a Game JSON file. Repeat to update. Include `script_orchard_generated/game.json` in the export preset. The Desktop Bridge also supports direct sync. Keep the generated folder out of Git if it contains unpublished material.

```gdscript
var player = preload("res://addons/script_orchard/player.gd").new()
if player.prepare("meeting", saved_story_state):
    player.finished.connect(save_story_state)
    player.cue.connect(play_cutscene_cue)
    add_child(player)
else:
    player.free()
```

Pass an empty dictionary for a new game. The panel emits timed cues, which the game maps to its own camera, animation and sound assets. To build your own UI use `script_orchard.gd` with `load_game`, `begin` for reset, `enter` to preserve progress, `trigger`, `present(place, hour)`, `current(locale)`, `choose`, `snapshot` and `restore`. Keep IDs stable for save compatibility. Mandatory quest steps must match before completion. Failure conditions are permanent for a playthrough. Destination gates use values after choice and reward effects. In **Game → Play**, inspect blocked choices and save a browser checkpoint. **Story map** connects lines across scenes and can attach quest completion and timeline events.

### Connect a project for direct sync

1. Open a Godot project once so it contains `project.godot`.
2. For an installed or portable bridge, set `godot` in `bridge.json` to the absolute folder containing `project.godot` and restart the bridge. When running from source, set `SCRIPT_ORCHARD_GODOT_DIR` before launch or put the path on one line in `private/godot-path.txt`.
3. Sign in as owner through the bridge. Create a dialogue and open **Game → Export → Sync to Godot**. Confirm that you want to replace the generated files. No game folder is selected by default.

The bridge writes `game.json`, `script_orchard.gd` and `SCRIPT_ORCHARD-LICENSE.txt` under `script_orchard_generated/` inside the configured project. Treat all three as generated files. The Godot integration uses the [AGPLv3 license](LICENSE). Keep the license with the code when distributing the add-on or standalone runtime. The JSON can include translations and audio attachments. Review it before sharing. Your project controls the mapping between entry names and in-game interactions.

### First playable branch

1. In **Game → Dialogue**, write an opening line and give it the entry name `intro` under **Direction and entry point**.
2. Add a second line. Return to the first, choose **Add choice** and set its destination to the second line.
3. Select **Play** to try the response. In **Routes**, run the simulator to inspect endings and trapped states.
4. Choose **Export → Game JSON** to download the data. Use the plugin for editor imports or the standalone runtime for your own UI.

- **Story map** groups dialogue by chapter and scene. Select a line to focus its incoming and outgoing links. **Routes** explores distinct game states from named starts, falling back to the first line. It reports trapped states and example paths to endings. The search stops at 8,000 states or 100,000 transitions and labels incomplete searches. A positive inventory or knowledge flag affects a response when you add a condition for it.

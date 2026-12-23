# Writing and game design

[Installation](README.md) · [Server and bridge setup](OPERATIONS.md)

## Find your way and protect drafts

The desktop sidebar keeps the same destinations in every workspace. Use the double arrow beside **Workspace** to switch between names and icons. Use the toolbar’s sidebar button to hide or restore the whole sidebar. On phones the drawer always shows destination names.

In Manuscript and Board, **Outline panel** shows or hides a separate pane beside the destinations. Switch between **Outline** and **References** in that pane. Drag its outer edge to resize it, or focus the edge and use the arrow keys, **Home** and **End**. Double-click resets the width. The browser remembers the pane and navigation choices independently. On small screens the pane sits below the destinations in the drawer.

Press **Ctrl+K** (**Cmd+K** on Mac) to find a scene, Codex entry, dialogue line, action or setting. Type a few words and press **Enter** to open the result. Press **Escape** to close search.

The address bar follows where you are, for example `#/<project>/codex/<entry>` or `#/settings/appearance`. Bookmark or share it to reopen the same scene, entry, dialogue line or tab. A link opened before signing in waits until you sign in. The browser’s **Back** and **Forward** buttons move between destinations. Choosing another scene or dialogue line updates the address without adding a step. On a phone, **Back** closes an open dialog or menu first.

**Settings** opens as a page with sections along the side.

| Section | What you find there |
| --- | --- |
| **Account** | Your collaboration display name, **Password and devices**, passkeys, access tokens, two-step sign-in and **Sign out** |
| **Appearance** | Writing preset, language, theme, layout, shortcuts, autosave interval, text size, Codex highlighting, proofreading, notifications and installation |
| **Project** | Project details, import and export, revision history, the full manuscript, **Manuscript language**, Trash and offline writing |
| **AI** | Connections to AI, your **Prompts** and, for the owner, **Who can use AI** |
| **Team** | [People, invitations and reader links](#work-with-other-people) |
| **Workspace** | Server backups and the audit log |
| **Server** | Storage, media, signed-in devices, off-site backups and connections to other programs |

**Language.** **Settings → Appearance → Language** changes menus, buttons and messages, for your account only. **Same as browser** is the default. Your manuscript, exports and prompts keep their own language, which you choose under **Settings → Project**. Mail and the menus of the Desktop app are in English.

**Workspace** and **Server** belong to the owner. Co-owners see **Team** when the owner lets them manage people. In the Desktop app, **Account** is called **Desktop**, and there is no **Team** or **Server**.

Every shortcut can be changed under **Settings → Appearance → Layout, theme and shortcuts → Keyboard shortcuts**. Select one and press the new keys. Backspace removes it and Escape keeps it. Shortcuts work by letter on every keyboard layout. Those with Ctrl+Alt rest while a dialog is open. **Reset shortcuts** brings the original keys back. **Reset layout** leaves them alone.

Use **Codex → New entry** and choose **Create entry** to save the first version. If you leave an unfinished entry or snippet, **Keep editing** preserves what you typed and **Discard** abandons the draft. This also applies when you choose a new destination through search or the browser’s **Back** button.

Existing Codex entries save as you type. You can close the entry dialog with **Escape** and keep your edits. Wait for **Saved** before reloading. Writers can edit different fields of the same entry together. If changes overlap, review the newer version before saving.

When a removal or a move offers **Undo**, select it while the notice is visible, including inside the entry dialog. Press **F8** to list the last five messages and undo from there. In Game, Undo also covers takes, cues, rules, effects, objectives, shifts and **Reset layout**. Undo restores a removed dialogue line in its original position along with its connections. If a later edit conflicts with the restoration, the app warns you.

### When the connection drops

Keep writing. **Unsaved** in the top bar means that your changes are only in this tab. They save by themselves once the server answers. Select **Retry** to try at once, or **Download unsaved copy** to keep a file. To close the tab while you are offline, set up [offline drafts](#offline-drafts) first.

### When two people change the same sentence

Edits by several writers are put together sentence by sentence. If you and someone else changed the same sentence, the saved text stays and your version waits beside it. Select **Compare versions** and decide for each place: **Keep this**, **Use this instead**, **Keep both** or **Write it anew**. **Before both changes** shows the earlier text. If someone went on writing in that place, **Add this** puts the other version after the newer text. A status or a picture can’t be added, so the dialog tells you when it replaces the newer one.

## Mention a Codex entry

In the manuscript, type **@** at the start of a line or after a space. Type part of a name or alias, then click or tap a result. With the keyboard, use **↑** and **↓** to move, **Enter** or **Tab** to insert, and **Escape** to keep typing literal text.

For example, give Mira Vale the alias *Scout* in Codex. Type `@sco` and choose **Mira Vale**. The editor inserts her name as a link. The @ and the search text disappear. Click the name in the manuscript to open her entry. Locations, objects and other Codex categories work the same way. You can also insert links in the split editor and Co-write.

For automatic highlighting of names you type normally, enable **Settings → Appearance → Highlight Codex references in scenes**. Explicit links made with @ work with that setting off.

## Game workspace

Open **Game** from the main toolbar or **More → Game** on a phone. Choose an activity, then a tool. Switching activities remembers the last tool during this visit. Narrow windows use a section picker. Ctrl+K or Cmd+K can open each tool directly. People who can only read see the same pages without **Readiness** and **Production**, and can’t change the story.

| Activity | Tools |
| --- | --- |
| Write | Dialogue, Cutscenes, Scene overview |
| Design | Flowchart, Story map, State, Quests, Schedules |
| Playtest | Routes, Play |
| Deliver | Readiness, Localization, Production, Export |

The top **Project export** button handles manuscripts and backups. **Deliver → Export** handles game files and Godot. Opening a tool never sends your story to an external editor.

In a long game, menus with more than 100 entries turn into a search field. Type part of the speaker, the text or the start name, then choose with the arrow keys and Enter. Dialogue, Localization and Production draw only the rows near the visible part. Use the search field on the page there, because the browser’s own search doesn’t see the rest.

## Write a conversation

Open **Write → Dialogue**. Use **New dialogue** once per conversation.

1. In Conversation, type a character name or alias and pick a suggestion, or enter a free-text speaker. For example, enter Nell and write “Did you bring the key?”
2. Select **Next turn** or press Ctrl+Enter (Cmd+Enter on Mac). Enter Ivo and “Which one?”
3. Add another turn. Keep or change the suggested speaker and enter “The one from the harbour.”
4. Choose **Play from start**, then **Continue** to step through the exchange.

In a speaker field, press Tab or Enter to move on to the line. To pick a Codex character from the list, highlight it with the arrow keys first. Tab or Enter then accepts it and moves to the line.

**Next turn** links two lines with a handoff. The game moves on without a player choice and shows its own **Next** button, so a handoff needs no label, translation or recording. **Add answer** turns the line into a player decision. In Details, a line with a single choice offers **Continue without a player choice**.

**Play** and **Flowchart** trace the selected line back to the conversation opening, even when two branches rejoin. If several openings lead there or the conversation is a closed loop, the selected line is the starting point. Use **Start at** to preview a particular branch.

Use **Add answer** or Ctrl+Shift+Enter (Cmd+Shift+Enter on Mac) for a decision, then **Reply** to create its destination. Fold a branch to concentrate on a different choice. A shared reply remains visible if another open path reaches it. Follow the numbered links to move between turns. Each reachable line appears once, including in loops. Leave a line without a destination to end that path.

**Script** emphasizes speaker and prose. Both views edit the same lines. Open **/ Commands** or type a slash at the start of a turn to insert a choice, camera direction or wait, or to inspect a condition. Cancel with Escape. Reading times are estimates. **Inspect** or **Details** opens the selected line’s full controls, including **Spoken line**, **Add next line**, **Add choice**, **Create reply**, direction, triggers and recordings. Close the panel to resume writing. On narrow screens details replace the writing pane.

Use **Line navigator**, **Compact spacing** and **Focus on writing** to adjust the workspace. Drag a divider or focus it and use the arrow keys, Home or End. Widths, panel visibility and spacing are saved locally. **Reset workspace layout** restores defaults.

Choose a character from Codex in either editor to track its ID through renames. Typing a free-text speaker detaches that link. If you delete a character, the speaker name stays available until you relink it. Check **Export** for missing references.

The navigator groups lines by manuscript scene and conversation. Search by speaker, phrase, ID or Start name. Choose a scene or interaction to narrow the results. On a phone, use **Browse**. In Details, choose **Open reply** to follow a branch and the back arrow to return to its parent.

## Review a scene and play a route

- Open **Scene overview** from the manuscript or **Write**. Follow links to cast, place, dialogue, storyboard, quests and open work. Reorder beats with the move buttons and record scene dependencies. In Board, compare pacing with scene length, dialogue time or choices and give setups a **Due by** scene. Use timeline filters to isolate a cast member, location or storyline. Codex links dialogue and voice work. Under **Relationship history**, save explicit snapshots at different scenes to compare links. Earlier relationships are never inferred from the current cast.
- In **Design → Flowchart**, drag a response to a destination or activate the response and then the destination by keyboard. Double-click to edit. Select multiple nodes to move or duplicate them together. Duplicated links within the selection point to the copies, and copies have fresh IDs and no duplicate Start names. Use **Fit**, the minimap or **Fullscreen** to find your way. Folding hides nodes temporarily. **Reset layout** clears manual placement. A chart with more than 100 cards draws only those around the visible part and offers **Find a card** to go to any line. When many cards fit on screen, outlines stand in for them. Select one to work with it.
- In **Playtest → Play**, choose **Player** for scene art, voices and optional typewriter text. Choose **Developer** for history, IDs, rule explanations and temporary state changes. **Step back** restores a previous step. **Edit this line** and **Resume playtest** let you revise text during a run. In Flowchart, **Find playhead** shows your last position. **Replay path** tries the same choices from initial state. **Save path as test** records a reproducible route and expectation under Routes. Temporary overrides are excluded. Save the test before leaving Game.
- In **Deliver → Readiness**, filter blockers, review items and unverified checks. Select a finding to open the affected item. Check again after changes. A disconnected bridge or missing comparison file means the external copy cannot be verified. Readiness does not replace export validation or a playthrough in Godot.

## Cutscene storyboards

Open **Game → Cutscenes** to plan a sequence and review its shot list. You can use this workflow without a game engine or a companion app. **Download storyboard** saves a local [Storyboard JSON v1](docs/storyboard-v1.md) file for a compatible editor. The file contains writing and timing information. An editor or game supplies the visuals, sound and playback.

- **Manuscript** creates a narration shot for each nonempty paragraph or line in the selected scene. Check long paragraphs and remove any private notes before sharing. After rewriting the manuscript, export it again. Paragraph numbers can change.
- **Conversation** starts at a dialogue line and follows every reachable reply, including replies in other scenes. The Cutscenes button below a spoken line follows single-parent links back toward the start. Use **Start with** to change it. Check the preview for missing lines or duplicate answers.
- **Copy as screenplay** gives you a linear text draft when the sequence can be represented without branches or ambiguous speaker names. Use JSON for choices, translations and timing.
- **Update storyboard** reads a file locally. Choose the most recent staged copy. The preview matches lines by ID or, for shots without an ID, by dialogue key. Set the key in **Dialogue → Direction and entry point → Start name**. For example, use `station.arrival` in both files.

To bring new keyed lines into your project, choose a destination scene and select **Import**. This adds independent dialogue lines to the project. If multiple shots share a key, the first nonempty one supplies the text. Connect branches in Dialogue if needed. The storyboard itself stays on your device.

After editing, return to **Update storyboard** and load the most recent staged file. Compare the incoming words with the project side by side. **Keep project wording** dismisses a difference for this review. **Use storyboard wording** changes the project. **Apply safe edits** asks before applying only changes with a known, matching baseline and unchanged speaker. Review conflicting, repeated and unversioned lines individually. Check new and unmatched shots and the outgoing preview before sharing. Unmatched shots retain their text. **Exchange history** shows recent actions during this session. Undo restores project edits while available. It cannot reverse a download or a write to Godot.

Download a new copy and review it in your editor. Shot order, camera work, assets, timing and route destinations stay as staged. To change the branch structure, edit it in the receiving tool or generate a new storyboard.

Choose **Use embedded dialogue only** to remove runtime keys from matched shots in the downloaded copy. Exported line IDs still allow later updates. Use **Game → Localization** to search by speaker, scene, Start name or text. Filter for **Missing** or **Needs review** before exporting.

For conditions, state changes or quest completion, use **Game → Export → Game JSON**. The storyboard exporter blocks conversations that depend on those rules. Timed cues become markers and voice recordings stay in the writing project. **Sync to Godot** delivers game data separately.

### Screenplay conversion

In **Cutscenes → Manuscript**, choose **Draft screenplay**. Use the speaker, emotion and cue controls or type directly. Select a preview beat to find its draft, or move the caret in the draft to check the corresponding beat. Resolve invalid directions before choosing **Create conversation**. This adds a new path in the chosen scene and leaves the manuscript intact. Until you apply it, the draft is temporary.

```text
SCENE: Platform
Nell enters from left
CAMERA: Wide
Nell [worried]: Is this the last train?
WAIT: 1.5
SFX: Bell
Ivo: Yes.
TRANSITION: Fade out
```

Use **NARRATE** for prose containing colons. A single matching Codex character name links the speaker. Lines such as `He knew one thing:` stay narration. Check lines marked **Read as narration**. Edit actions in **Triggers and cutscene timeline**. A final cue with no dialogue becomes a visual beat. Camera and music instructions need interpretation by the receiving editor.

### Exchange through Desktop Bridge

With a configured Godot project and an owner sign-in through Desktop Bridge, choose **Send to Godot** to create `script_orchard_generated/storyboard.json`. Open the file in your editor and save changes there. **Load from Godot** brings the current copy back for review. Each incoming line can replace the matching project wording. A different speaker detaches the old character link. A repeated line needs one consistent choice. **Send to Godot** writes the preview using current project wording. It retains one previous copy in `storyboard.json.previous`. A changed destination requires another load. Keep the editor idle while writing and make versioned backups separately.

The exchange uses one file per configured directory. For multiple sequences, use named downloads and **Update storyboard**. Game JSON sync remains a separate action. A browser without Desktop Bridge uses the same upload and download workflow.

## On a phone

Sign in over HTTPS. In the bottom bar, **Write**, **Board** and **Codex** switch views. **More → Focus mode** opens the manuscript with fewer controls. Use **Format** to reveal writing tools. Selecting text brings up actions without shifting the manuscript.

- **Install** from **More → Install Script Orchard** or **Settings → Appearance**. If the prompt is unavailable, use the browser’s **Install app** or **Add to Home screen** menu. On iPhone or iPad, use Safari’s **Share → Add to Home Screen**.
- **Capture** an idea or a dialogue fragment to save it to Snippets. Choose **Character** to create a Codex entry that appears in Speaker suggestions. Check the project name before saving. To build a playable exchange, open **More → Game**.
- **Share** selected text to the installed app on supported Android browsers. Review the capture and choose where to save it. If the app is missing from the share menu, copy the text into **Capture**.
- **Read** with **More → Read manuscript**. Adjust the theme and text size, then select a scene title to continue editing. The word count beneath the editor also opens reading options for a chapter or act.

### Offline drafts

While connected, open **Settings → Project → Offline writing** on HTTPS or loopback. Enter a separate passphrase of at least 12 characters and choose **Enable offline writing**. Installation alone does not save a project offline.

1. Before closing a disconnected tab, wait for **Saved offline**. If the app says changes are not backed up, keep the tab open and download a copy.
2. Use **Open an offline copy** when disconnected, or **Resume saved copy** in Settings after signing in. Use the same browser, workspace address and account to sync.
3. After a reload, enter your passphrase in the bar at the top and select **Unlock** to keep the copy up to date. The passphrase is never stored, so offline saving stays paused in that tab until you do. Each tab keeps its own encrypted copy. They come together when you unlock them.
4. If you and someone else changed the same sentence meanwhile, [compare the versions](#when-two-people-change-the-same-sentence).
5. Wait for **Saved** before using **Remove offline copy**. Signing out leaves the encrypted copy on the device. Clearing site data removes it.

Pictures in scenes are kept with the copy, up to 200 MB. Co-writing, AI and the thesaurus need the server.

## Plan and write

Board cards show a text preview. Choose **Show more** or **Show less** to change how much you see. Use **Add summary** or **Edit summary**, then **Done** to return to the preview. Expanded summaries and resized text areas are remembered in this browser for this workspace address.

Open **Board** to search across scenes, summaries, labels, threads, cast and aliases. Combine a search with a status filter and switch between Chapters, Outline and Corkboard. Choose an outline row to edit it. Returning to Board keeps your filters until you clear them or reload the workspace.

The editor footer shows today’s net words against your daily goal, the words written in this browser session and, when set, the scene’s word target. Select the goal meter to change the daily goal, the scene target, a manuscript word target and a deadline. With a target and a deadline the meter shows the words per day needed to finish. You can also set a scene’s target in **Board → Scene details → Word target**. Cards with a target show their progress. Today’s count follows the date on your device and refreshes after each save.

The same panel starts a **Sprint** of 10 to 60 minutes. The footer then shows the minutes left and the words you wrote. **End sprint** there stops it early. **Writing statistics** shows your streak, a calendar, words by project and your sprints. Choose days of rest there, so that a streak goes on over them. Only you can see this page. You can save it as CSV or choose **Delete my statistics**.

Press **Ctrl+F** (**Cmd+F** on Mac) to find text in the current scene or **Ctrl+H** to find and replace. Matches are highlighted. Use **Enter** and **Shift+Enter** or the arrows to move between them, and turn on **Match case**, **Whole word** or **Regular expression** as needed. **Replace** changes the current match and **Replace all** changes the whole scene. Undo reverses either. **More → Find and replace** opens the same bar.

Use **References** in the sidebar for a quick Codex or snippet lookup beside the current scene. Choose **Outline** to return to the scene list. On phones, **Format** expands the writing toolbar. Select the word count below the editor to read a chapter, act or the entire manuscript with estimated reading time. Select a scene title to continue editing it.

### Pictures, footnotes, synonyms and reading aloud

These are in the toolbar under **More**, beside alignment, highlights and scene breaks.

- **Pictures.** Paste or drop a PNG, JPEG, GIF or WebP file into a scene, or choose **Insert picture…**. Write a caption below it. **Picture options** holds the description for people who can’t see the picture, its width and its position. Large pictures are made smaller, and the camera’s data, such as the place, is removed.
- **Footnotes.** Press **Ctrl+Alt+N** to add a footnote at the cursor or to open the one beside it. Numbers follow the text. An empty footnote is removed when you close it.
- **Synonyms.** Place the cursor in a word and press **Ctrl+Alt+Y**, or right-click the word while **Mark mistakes while I write** is on. Choose with the arrow keys and Enter. Shift and right-click opens the browser’s own menu. The thesaurus knows English only.
- **Read aloud.** Press **Ctrl+Alt+A** to hear the selection, or the text from the cursor to the end of the chapter. Press it again to pause. Choose the voice and the speed in the bar. Footnotes are not read. In Co-write, **Read aloud** reads the shared draft, also while others write in it. The voices come from your browser or system. A voice marked **(online)** sends the text it reads to its provider and is used only if you choose it.

## Write and review

- **Manuscript → Co-write** opens a shared rich-text draft for the selected scene. Other editors open the same scene and click Co-write. Changes synchronize through Yjs and are saved separately on the server. Wait for In sync before closing. Publish draft saves the previous manuscript text in Drafts. If a separate edit arrives during publication, reopen the draft to reconcile it. Several people can write in the same footnote of a shared draft at once. This mode requires a live connection.
- **Undo** takes back your own writing. Outside a shared draft, one Undo can reach over a place where somebody else has written since. It then changes nothing and says so. Take your own words out by hand.
- Drag the dotted handle on the sidebar or assistant to either side. Drag the inside edge to resize, or focus it and use the arrow keys. Reorder scene tabs by dragging and Shift-click a tab to open a second document. Drag the divider to resize both editors. Spelling and common slips are underlined in a scene as soon as the cursor leaves the word: red for spelling, yellow for unknown names and blue for grammar. Right-click a marked word, or tap it on a phone, for corrections, **Ignore** and the dictionaries. Press F7 or choose **Proofread** in the toolbar to review the whole scene in a card that steps through the findings: choose a correction, change every place at once, **Ignore** it, or add the word to a dictionary. In English text, the menu of a grammar finding also has **Synonyms** for the word you clicked. During a review, click any marked word to jump to it. **Next scene** carries the review on. British and American spellings are both accepted. The number on the button counts them. To leave marking to your browser or system instead, turn off **Settings › Appearance › Mark mistakes while I write**. The check runs on the workspace server and covers the first 200,000 characters of a scene.
- Proofreading covers English, Greek, French, German, Spanish, Italian, Portuguese (Brazil and Portugal) and Dutch. It recognises the languages of each scene by itself. To set them yourself, choose them under **Settings › Appearance › Languages** or **Options…** in the proofreading card; the choice belongs to the project. **Settings → Project → Manuscript language** is a separate choice. It sets the direction of the text, hyphenation, the words that exports add and the first language to proofread in. **Automatic** looks at the text. Each paragraph follows its own first letter, so Hebrew or Arabic and English can take turns. All languages get spelling, repeated words, spacing and capitals. English and Greek also have grammar checks of their own: Greek covers missing or misplaced accents, final sigma, Latin letters inside Greek words, the final “ν” of “την”, “στην” and “δεν”, and “πού” and “πώς” in questions. A Greek Codex name covers its other cases. Words written all in Greek capitals are not checked, because capitals carry no accents.
- Proofreading skips Codex names and aliases, plus two lists of your own under **Settings › Appearance**. The **project dictionary** belongs to the project and is shared with everyone who writes in it. The **general dictionary** follows your account into every project. Add a word or paste several, edit one in place, or remove it. Text in a language that isn’t covered stays unmarked, and your browser checks it if it can.
- **Drafts → Track changes** marks what everyone changes in the scene from then on. The button then reads **Review edits** and opens the list, which includes split and joined paragraphs and formatting. Use **Accept edit** or **Reject edit** for one change, tick several for **Accept selected** or **Reject selected**, or decide on the whole scene with **Accept changes** or **Reject changes**. Each decision offers Undo. **Projects → Compare branches** compares an accessible project and lets you copy changed scenes to alternate drafts.
- **World → Maps** lets you upload PNG, WebP or JPEG maps and pin Codex locations. Choose a place under **Add a pin**, then click the map or select **Place in the middle**. Drag a pin to move it, or use the arrow keys, with Shift for larger steps. Original images up to 64 MiB are stored separately from project revisions. Portraits include a portable thumbnail. Original portrait files are project-specific. Map images and originals travel with server backups and new branches. Exported JSON contains image references.
- **Projects** lists every project you can open with its word count, last edit and the other projects in its universe. The owner can create a blank project or a sequel in the current universe, rename, duplicate and delete projects. A duplicate starts as an independent copy with private Codex entries. Link an entry in **Codex → AI & sharing**. Only marked entries synchronize between related projects. Unsharing or deleting one removes it from the other projects, except where turning points or knowledge were written on it. Those projects keep a private copy, which becomes the shared entry again when you share it again, unless it was changed there. Imports and restores preserve the existing universe’s shared records. Co-owners can rename and delete the projects they run.
- **Delete** asks you to type the project title. The server first saves a full snapshot under **Settings → Workspace → Server backups**, then removes the project’s revisions, images, shared drafts, access rules and activity. Audit entries stay. The last remaining project cannot be deleted. To recover a deleted project, restore that snapshot as described in [server setup](OPERATIONS.md).
- **Create sample project** adds *The Lantern Tide* as a separate project: two short chapters with linked Codex entries, a daily goal and a branching conversation with a choice, a variable and a quest. A new workspace offers it once above the empty manuscript.
- **Board** supports dragging scenes within and between chapters. Dropping on a card inserts before it. Dropping on the column appends. Moving the only scene leaves a blank scene behind. Open Scene details to assign cast, location, labels, beats and plot threads.
- **Review → Find and replace** searches the whole project: scenes, planning, Codex, snippets, world, comments and dialogue with its translations. Chats, saved drafts, the trash and names your game code uses are left out until you select them under **Choose places…**. Choose **Match case**, **Whole word** or **Regular expression**. Every match appears with its context and a checkbox. **Replace selected** changes only checked matches and **Replace all** changes every match. Formatting and Codex links are kept, and IDs, links and media never change. A snapshot is saved first and one **Undo** reverses everything. Fields edited after the search are skipped. In a regular expression, `$1` or `$<name>` in the replacement inserts a captured group. A pattern that takes too long is stopped.
- To rename a character or place, open the Codex entry, choose **More entry actions → Rename everywhere** and type the new name. The preview lists every whole-word mention of the old name with matching case. Uncheck any you want to keep, then apply. Undo reverses the rename and the replacements.
- **Review** shows scene and project counts, missing references, conflicting fields and a script-level AI consistency check. History highlights manuscript and note changes.
- **Manuscript** supports a second editable scene, [comments](#comments), prompt presets and scene summaries. Turn on automatic summaries per open scene for a local Ollama draft after an editing pause. The writer reviews the result. Add future reveals as Codex turning points and keep the base description spoiler-free. Selecting a full manuscript, chat history or explicit reference may include later story details.
- **Game** stores NPC lines, player choices, conditions, consequences and translations under stable IDs. State variables hold numbers, including character scores and flags. Quest prerequisites and rewards have descriptive text. Configure rules for executable requirements and rewards. Completing a quest requires all selected dependencies and conditions. Dialogue choices apply their effects first, followed by quest effects. Play keeps simulated changes separate from the script. Flowchart shows links and loops.
- Every condition in a list must hold. Choose **Add OR group** for alternatives where any one is enough, such as trust of at least 3 or a bribe. A rule whose variable was deleted shows **Missing variable** until you choose another. A variable cannot be deleted while a line, choice, quest, objective or failure rule uses it. Its card says how many rules do.
- Give a variable or quest a **Code key** such as `trust` so game code can use it instead of the generated ID. A new item takes its key from the title until you edit the key. Keys use lowercase letters, digits and underscores, start with a letter and are unique among variables and among quests. Renaming the title later keeps the key. **Use** suggests a key in Latin letters for Greek and Cyrillic titles too.
- **Game → Export** writes versioned JSON with lines, choices, variables and quests. Empty targets end the conversation. Translation keys are language codes. CSV flattens lines and choices with parent IDs, one column per language and JSON rule arrays. Handoffs are left out. Formula-like cells are prefixed with an apostrophe for spreadsheets, and files start with a byte order mark so Excel shows accents correctly. Use JSON for exact source strings. **Suggest branches** sends the current game graph along with the configured scene context and only accepts known references.

### Other tools

- **Revision history** compares revisions and restores the active scene or the whole project. **Restore current scene only** brings back the text with its undecided edits, the title and the summary. Drafts, comments and prerequisites stay as they are. **Keep a snapshot** saves a version by hand. The newest 50 autosaves are kept. Older ones thin out to one per hour for a week and one per day for 90 days. Only days with changes count. Snapshots, imports and restores stay. Only if there are more than 50 in one day, the oldest of that day go after a week. A version that is damaged is marked, and the rest keep working.
- **Settings → Project → Trash** keeps what you deleted. **Recover** brings back only what the project no longer has. A scene that has other text there now comes back as a second version.
- **World → Timeline** links dated events to scenes and arranges parallel storylines in lanes. Events keep the place you give them by hand. **Sort by date** puts them back in order. **World → Relationships** shows connections as a graph, family tree, hierarchy or list. Use the hierarchy to nest places or factions under a parent, and its search field to find one.
- **Board → Pacing** plots tension and tone by scene and marks unrated scenes. **Board → Threads** tracks storylines, setups and payoffs. Rename a thread to update all its scenes. If the name already exists, choose **Cancel** to keep both threads or **Merge threads** to combine them. Use **Undo** to reverse a rename or merge.
- **Codex → Edit categories** adds, renames, reorders and deletes the categories of a project. Renaming one updates its entries and templates, and using the name of another category merges them. Deleting one that is in use asks where its entries go. The person button marks categories that hold characters, so a renamed category still works in dialogue and AI context.
- **Codex → Templates** defines reusable entry layouts. Open an entry to edit its **Relationships**, check **Appearances** or record turning points in **Arc**. Learned facts enter prompts starting at the selected scene.
- **Review** tracks net daily word changes. **Pacing, repeated phrases and character appearances** is calculated only while it is open. Search by meaning with the Ollama model `all-minilm`, or use the keyword fallback. Under **Plot holes**, **Check chapters now** reads the manuscript passage by passage with a summary of earlier evidence. You can keep writing meanwhile. **Continue checking** reads only new or changed passages. Findings stay until you clear them or reload the page, and leaving Review stops the check. Automatic checks use local Ollama while Review is open. Check suggestions against the full script.
- **Writing assistant** supports a saved primary model and an optional fallback for each task. The fallback can receive the same prompt and selected writing. Replies stream as providers deliver them. The Codex CLI can deliver a full message at once. In revision tasks open **Review individual changes** to apply only selected edits. Accepted text keeps its paragraphs, headings, lists and emphasis. Use `{{project}}`, `{{chapter}}`, `{{scene}}`, `{{summary}}` and `{{selection}}` in saved prompts. Separate up to five steps with a line containing only `---`. Use `{{previous}}` for the preceding answer.
- **Game → Flowchart** lets you drag nodes by their grip or use the arrow keys. Select a response, then select its destination or end it. The quest dependency graph uses the same controls. Checks flag disconnected nodes, loops and incompatible numeric ranges. These checks do not prove every state is reachable. Play keeps visited IDs and up to 200 recent distinct completed paths in this browser.
- **Voice acting** stores direction, emotion, status and a short audio attachment per line. Recordings and portraits are stored once as project media, so they do not count against the size limit of the project text. The server has a [separate limit](OPERATIONS.md#settings) for them, 2 GB per project unless the owner changes it. Browser recordings, and uploads in formats Godot cannot play, are converted to WAV; WAV, OGG and MP3 uploads keep their format. Game JSON exports carry recordings as separate files. AI branch suggestions omit audio. In Localization choose a language code, generate a draft and review it before accepting.

## Work with other people

**Settings → Team** shows who can do what in each project.

| Role | What this person can do |
| --- | --- |
| Viewer | Read the manuscript, the world and the playable game, and export the manuscript |
| Commenter | Also write comments and see everyone’s open comments |
| Editor | Also write, with drafts, notes, chats and history |
| Co-owner | Also rename and delete the project and tidy its files |

Viewers and commenters never receive notes, drafts, tracked changes, chats, snippets or history. While changes are tracked in a scene, they read its text from before them. Only the owner creates projects and appoints co-owners. With **Co-owners can manage people in their projects** on, co-owners can invite people to the projects they run.

- **Invite somebody** makes a link for a new account. Choose a role for each project, select **Create link** and send the link. It works once, for 7 days. The person chooses a username and a password of at least 16 characters. **New link** replaces a link and **Withdraw** ends it. Your server can also send it by email if [mail is set up](OPERATIONS.md#invitations-by-email).
- **Add an account yourself** if you would rather hand over a username and password.
- **New reader link** opens a reading page for beta readers who have no account. Choose whether they can **Read** or **Read and comment**, which chapters they see, when the link ends and, if you like, a passcode. The link is shown once. **End link** stops it. **See the page as readers do** opens the page for you. Anyone who has the link can use it, so add a passcode for sensitive work.

### Comments

Select text in a scene and choose **Comment**, or open **Scene comments** in the toolbar. On the reading page the button is **Comment on this passage**. Reply to a comment, resolve it, or show only **Open**, **Resolved** or **Mine**. **All scenes** lists the comments of the whole project and marks what is new. A comment stays in the list when its passage changes. A scene holds up to 2,000 open comments, and 10,000 with the resolved ones. People who can comment also see the open comments of others in the chapters they can read.

## Import and export

### Export a manuscript

Open **Export** at the top. Choose a **Preset** for an e-book, a paperback, a manuscript for agents or a screenplay, or choose a **Format** yourself: EPUB, PDF, screenplay PDF, Final Draft, Word, Markdown, one Markdown file for each chapter, or plain text. Then select the download button. Scene titles are left out unless you turn on **Scene titles**. Problems, such as a letter that the PDF font lacks, are shown in the same window.

**More options and preview** has everything else.

- **Choose chapters** leaves chapters or scenes out. The numbers of the others stay the same.
- Set the page size, font, line spacing, chapter headings, the sign between scenes and margins for a bound book.
- Add a cover, half title, title page, copyright page, dedication, epigraph and contents page before the story, and acknowledgements, a page about the author and other books after it. **Edit** beside a page opens its text.
- The preview shows the first pages of EPUB, PDF and screenplay files. Word files have none.
- **Save as preset** keeps your choices for everyone who writes in the project.

Word files come in two styles. **Book** has a title page, contents and page numbers. **Standard manuscript** has double spacing, your contact details, a word count and `#` between scenes. To add page numbers to the contents, right-click them in Word and choose **Update field**. Word and Final Draft files include open comments only if you select **Comments**. PDF and Word can’t show WebP pictures, so use a PNG or JPEG cover.

To keep a full copy, use **Save portable project (.scriptorchard)**. It includes the Codex, the game and linked media, and you can protect it with a passphrase. **Project data (.json)** holds the text, portraits, covers and voice recordings. Pictures in scenes, other Codex images and maps are left out. Manuscript formats leave out what they have no place for, such as notes and the Codex.

### Import a manuscript

**Export → Import project → Choose file…** reads Word `.docx`, rich text, Markdown, plain text, Final Draft `.fdx`, Fountain and Script Orchard files. A ZIP file can hold a Scrivener project, a NovelCrafter export or one text file for each chapter. OpenDocument, older `.doc` files and PDF can’t be read.

You see the chapters, and what can’t be kept, before anything is saved. Then choose **Into a new project**, at the end of the open one, or in place of it. A copy of the replaced project stays in History. If a project file lacks pictures or recordings, the preview names them.

**Undo** takes an added file out again. If you worked on it since, Script Orchard names what changed and offers to move the added parts to the trash. Your own scenes stay.

- **Word.** Title and Subtitle become the project and its author. Heading 1 and 2 are acts and chapters. If only one of them is used, it marks chapters, and **Largest headings** lets you decide. Heading 3 starts a scene, and so does a line with `***` or `#`. Emphasis, lists, tables, alignment, footnotes, comments and pictures are kept.
- **Scrivener.** Close the project in Scrivener, compress the `.scriv` folder to a ZIP file and choose that. Synopses, notes, labels, comments and footnotes come along. Research becomes snippets.
- **Fountain.** Sections become acts and chapters. Scene headings, summaries, dialogue, notes and emphasis are kept. Extra blank lines, struck-out text, highlights and links are lost.
- **A newer Script Orchard.** If a file or backup comes from a newer version, the app lists what would be lost. Update first to keep it.

Files for games have [their own page](#other-game-tools-and-translators).

## AI and subscriptions

Sign in as the workspace owner. The **Codex** section is your story bible. **ChatGPT · Codex** in the model picker is the AI tool.

| Where you open the workspace | How to use your subscription |
| --- | --- |
| Computer running Desktop Bridge | Choose **Open workspace** from the tray. The default browser port is 3019. |
| Server website, LAN address or installed web app | [Pair your SSH bridge](OPERATIONS.md#pair-a-computer-for-remote-ai) once. Open the server address on your device. Prefer HTTPS. |

1. Keep the paired computer awake, connected and signed in to the provider. Open **Settings → AI → Recheck**. On the website, look for **Paired computer via SSH**.
2. In **Assistant**, choose **Refresh models** and select **ChatGPT · Codex** or a Claude model. On a phone, **More → Workshop** also offers model selection.
3. For a first check, start a fresh chat with invented text. In **Context**, select **None**, clear references and uncheck **Include matching Codex entries** and **Include previous summary**. Type your instruction and choose **Use Codex or Claude manually** to preview the prompt before sending. **None** omits scene text. The project title, Codex entries marked for permanent inclusion, selected references and recent chat can still be present.
4. Ask for a short response, such as “Reply with only ORCHARD7”. Repeat with another provider and a different word. A successful response verifies generation. A connected status only confirms sign-in.

The web app needs a live connection for generation. Local Ollama, semantic search and direct Godot sync are separate from subscription pairing.

**OpenAI-compatible APIs.** The owner can connect LM Studio, llama.cpp, vLLM, OpenRouter or another hosted API in **Settings → AI → Use an OpenAI-compatible API**, or the server can be [configured with environment variables](OPERATIONS.md#openai-compatible-endpoints). Choose **Refresh models** and select a model named **API · …**. Like subscriptions, these models ask before sending queued work, and automatic summaries and checks skip them. Editors see them only when the owner allows it. Viewers never do. Under **Settings → AI → Who can use AI**, the owner can also turn AI off for editors, limit the requests of each person per day and see how many were made.

**Accept revision** in Workshop shows the changes paragraph by paragraph before anything is applied. Choose the changes to keep and apply them. The previous scene is saved in **Drafts** as *Before AI revision*. Unchanged paragraphs keep their formatting, and Codex links and highlights are restored in changed paragraphs where the same words remain.

Choose a specialist or a custom profile, preview the current prompt and queue reviews, chapter revisions, summaries, Codex facts or translations. The playtester offers three player perspectives. Use **Game → Routes** for deterministic reachability checks. Generated changes require review. Enable automatic extraction only if you want to send edited scenes and completed chapters to the selected model after a pause. This preference is per browser, account and book. Automatic scheduling needs the page open. If changed scenes can’t be sent, Workshop says why and when it tries again. Once submitted, jobs keep running after the tab closes. The queue resumes interrupted work on restart, which can repeat a provider request.

**Workshop queues are separate.** A job started at the bridge address lives in the bridge’s private `assistant.sqlite`. A job started on the server website lives in the server database, even when the paired computer generates the answer. Return to the same queue to review the result. **Clear queue** deletes its saved jobs, prompts and results. The usage panel counts runs, successful completions, elapsed time and output characters for that worker.

Assistant, the writing assistant and Workshop estimate the size of a request at about four characters per token. Open the estimate to see how much comes from the scene or manuscript, Codex entries, snippets, summaries and chat history. A warning appears when the request is larger than the model can read. Local Ollama models use `OLLAMA_CONTEXT` from the server (16,384 tokens by default). Subscription and API models are assumed to have large windows. **Check script against lore** warns before sending a manuscript that is too long. In **Context**, type in **Filter references** to find Codex entries and snippets by name.

Choose an installed model in Assistant, or select prose and choose **Edit selection**. Choose a prompt and press **Generate**. **Compare models** sends the same instruction and reference material to all selected providers. A cloud selection sends the included writing to that provider and uses the signed-in account. Review each result, edit it if needed, and accept, reject or save it to Snippets. Accepted results keep their Markdown paragraphs, headings, lists and emphasis, and Undo reverses the insertion in one step. Generated chat replies are stored in the workspace. At the bridge address, check **Connections and usage** for available ChatGPT windows and last response token counts. Claude does not always publish remaining allowance to the CLI. Check your account for limits and any paid overage settings.

### Chat in Assistant

Choose **New chat** for a fresh conversation, or use the conversation list to return to a saved thread. Selecting a starter puts the prompt in the message field for you to edit. **Edit prompts** opens **Settings → AI → Prompts**, where you create, edit, reorder and delete them. Each writing preset has its own list, and only you see yours. **Prompts for this project** are shared with everyone who works on it. Press **Enter** to send or **Shift+Enter** for a line break.

Your question appears immediately. The status shows the provider and elapsed time. Some models send partial text as they write. Codex may deliver the entire answer at once. **Stop** ends the reply and keeps what arrived. If a reply ends early, choose **Continue** for the rest or **Retry** to ask again. **Regenerate** asks for another answer. The arrows beside it show the last five, and the conversation goes on from the answer you see. A reply goes on while the assistant is closed or in focus mode. Exchanges are saved to Chats.

Choose **Expand chat** in the Assistant header to use the whole window. **Return to sidebar** or **Escape** brings the editor back. Switching layouts keeps the conversation, draft and any running reply. The browser remembers which layout you last used. Unsent drafts stay in the current session only.

Replies display Markdown headings, lists, emphasis, links, tables, quotations and code. To put a completed reply directly into the manuscript, place the cursor or select a passage in the editor. Under the reply, choose **Insert at cursor** or **Replace selection**. In split view the last active pane is the target. Undo once to reverse the insertion.

Choose **Copy reply** and paste normally into the manuscript or Co-write to keep the formatting. To reuse a passage, select it in the reply and copy normally. **Copy reply** sends the original Markdown to plain-text tools. Choose **Save as snippet** to keep the reply in your project.

### Manual prompts

Choose **Assistant → Context** and select the scope and references. Write your instruction and click **Use Codex or Claude manually**. Read the prepared prompt before copying it into another tool. Paste the result back to save it to the conversation. You can do this with no connected model.

## Godot projects

Download **Game → Export → Download add-on (.zip)** and extract it in the project root, or run `node install-godot.mjs ../your-game`. Enable Script Orchard in Godot project plugins. The add-on needs Godot 4.4 or later. Choose **Project → Tools → Import Script Orchard story** and select a Game JSON file. Repeat to update. When the story has recordings, **Game JSON** downloads a ZIP: extract it and import its `game.json`; the recordings in the `vo/` folder beside it are copied too. Include `script_orchard_generated/game.json` and `script_orchard_generated/vo/` in the export preset. Desktop and the Desktop Bridge also support [direct sync](#connect-a-project-for-direct-sync). Keep the generated folder out of Git if it contains unpublished material.

```gdscript
var player = preload("res://addons/script_orchard/player.gd").new()
if player.prepare("meeting", saved_story_state):
    player.finished.connect(save_story_state)
    player.cue.connect(play_cutscene_cue)
    add_child(player)
else:
    player.free()
```

Pass an empty dictionary for a new game. The panel emits timed cues, which the game maps to its own camera, animation and sound assets. It shows player choices, a **Next** button for handoffs and **Close** at the end, and plays each line's recording unless the take is stale. Set `play_voice` to false to turn playback off. Set `allow_leave` to also offer **Leave** while choices are showing. The captions `next_label`, `close_label` and `leave_label` pass through `tr()`, so add them to your translations. To build your own UI use `script_orchard.gd` with `load_game`, `begin` for reset, `enter` to preserve progress, `trigger`, `present(place, hour)`, `current(locale)`, `choose`, `advance`, `snapshot` and `restore`. Keep IDs stable for save compatibility. Start names and line IDs must be unique. For Game JSON, `current(locale)` tries a region, language and then source wording. It returns the matched language code, actor and scene IDs, plus the corresponding recording and seconds. Skip playback when `audio_stale` is true. An untranslated line can use its source recording. A translated line without its own recording stays silent. Mandatory quest steps must match before completion. Failure conditions are permanent for a playthrough. Destination gates use values after choice and reward effects. In **Game → Play**, inspect blocked choices and save a browser checkpoint. **Story map** connects lines across scenes and can attach quest completion and timeline events.

### Runtime API

```gdscript
var story = preload("res://addons/script_orchard/script_orchard.gd").new()
story.variable_changed.connect(func(key, old_value, new_value): print(key, " ", new_value))
story.quest_completed.connect(func(key): show_badge(key))
if not story.load_game("res://script_orchard_generated/game.json"):
    push_error(story.last_error)
elif story.enter("Tavern door"):
    var line: Dictionary = story.current(TranslationServer.get_locale())
    if line.auto:
        story.advance()
```

| Method | Use |
| --- | --- |
| `current(locale)` | The line, its available `choices`, `ending` and `auto`. When `auto` is true, show your own Next control and call `advance()`. `audio` names the recording relative to `game.json` and `voice` is its full path. |
| `load_voice(audio)` | The recording as an `AudioStream`, or null when there is none. Imported files load as resources, so recordings work in exported games. |
| `choose(choice_id)` | Take a player choice. |
| `advance()` | Follow a handoff, or leave the conversation at an ending. |
| `get_var(key)`, `set_var(key, value)`, `add_var(key, amount)` | Read and change a variable by code key or ID. Setters apply quest failure rules and emit `variable_changed`. |
| `is_quest_done(key)`, `is_quest_failed(key)`, `quest_state(key)` | Quest progress by key or ID. `quest_state` returns `completed`, `failed`, `open` or an empty string for an unknown quest. |
| `snapshot()`, `restore(save)` | Save and load progress. |

Signals: `line_started(line_id)`, `choice_made(choice_id, line_id)`, `variable_changed(key, old_value, new_value)`, `quest_completed(key)`, `quest_failed(key)` and `conversation_ended(line_id)`. Each `key` is the code key, or the ID when there is none. Change state through the setters rather than `values` so that failure rules and signals run. When a call returns false, `last_error` explains why, for example a repeated start name in `load_game`.

`snapshot()` records the save `format` and the export `revision`. `restore` accepts saves made with earlier exports of the story. New variables start at their initial value, removed variables and quests are skipped with a warning, and a deleted line resumes outside a conversation. Only malformed saves, or saves from a newer format, are rejected.

### Connect a project for direct sync

1. Open a Godot project once so it contains `project.godot`.
2. In Desktop, choose **Choose Godot project…** under **Game → Deliver → Export → Direct sync** and pick the folder that contains `project.godot`. For an installed or portable bridge, set `godot` in `bridge.json` to the absolute path of that folder and restart the bridge. When running from source, set `SCRIPT_ORCHARD_GODOT_DIR` before launch or put the path on one line in `private/godot-path.txt`.
3. Sign in as owner, in Desktop or through the bridge. Create a dialogue and choose **Sync to Godot** in the same place. Confirm that you want to replace the generated files. No game folder is selected by default.

Sync first reads every recording. If one can’t be read, the Godot project stays as it was and the message names the line. Godot plays WAV, Ogg Vorbis and MP3. If a take uses another format, choose **Convert to WAV** and sync again.

The bridge writes `storyboard.gd`, `game.json`, `script_orchard.gd`, `SCRIPT_ORCHARD-LICENSE.txt` and the `vo/` recordings under `script_orchard_generated/` inside the configured project. Treat them all as generated files. The Godot integration uses the [AGPLv3 license](LICENSE). Keep the license with the code when distributing the add-on or standalone runtime. Recordings the story no longer uses are removed from `vo/`, unless you changed the file yourself. Both folders must be regular folders, not links. The JSON can include translations. Review it before sharing. Your project controls the mapping between entry names and in-game interactions.

### First playable branch

1. In **Game → Write → Dialogue**, write an opening line and choose **Inspect**. Give it the entry name `intro` under **Direction and entry point**. Names can contain spaces, such as `Tavern door`. Spaces at either end are removed when you leave the field. Each start name must be unique. Godot rejects a file with a repeated name, so the line shows an error and **Game JSON** and **Sync to Godot** stay unavailable until you rename it.
2. Add a second line. Return to the first, choose **Add choice** and set its destination to the second line.
3. Select **Play** to try the response. In **Routes**, run the simulator to inspect endings and trapped states.
4. Choose **Export → Game JSON** to download the data. Use the plugin for editor imports or the standalone runtime for your own UI.

- **Story map** groups dialogue by chapter and scene. Select a line to focus its incoming and outgoing links.
- **Routes → Simulate routes** plays every way through the story. It begins at named starts, events and scheduled lines, or at the first line when nothing has a start name. A conversation can begin as soon as its requirements hold, with the state that earlier ones left behind. The report lists trapped states, the shortest route to each ending, lines that nothing reaches and variables that no choice changes. Those variables keep their initial value here, although your game code may set them. Traps that need a repeated conversation are listed apart. In a very large story, **Not decided** marks what the search could neither reach nor rule out. A positive inventory or knowledge flag affects a response when you add a condition for it.

## Other game tools and translators

All of these are under **Game → Deliver → Export**.

- **Ink, Yarn and Twine.** Choose Ink, Yarn Spinner 3, Twee or a Twine HTML file. The page lists what the format can’t hold before you select **Download story file**. **Import from Twine** adds the passages of a Twee or HTML file as lines and their links as choices. Code is left out and named, so that you can add the rules by hand.
- **Unity and Unreal.** This is a preview. The files have not been tried inside either engine yet, so use a copy of your project. Unity gets an importer and a script that plays the story with its rules. Unreal gets data tables with matching C++ structs, and your game applies the rules. The README in each download explains the steps.
- **Translators.** Choose XLIFF, PO or Excel, enter a language such as `pt-BR` and select **Download for translators**. The file has notes on who speaks, where and how. [Bring it back](#recording-and-language-review) under Localization.
- **Restore a game.** Open a `game.json` or `game-export.zip` from Script Orchard. You see what changes first. **Replace the game in this project** saves a snapshot before it does so. **Open as a new project** leaves this project alone.

## Recording and language review

Use **Game → Localization** to approve individual lines and player responses. Needs review includes translated wording without a matching approval for both versions. Restoring those exact versions restores approval. To bring back a translated **Dialogue CSV**, XLIFF, PO or Excel file, choose **Import translations**. Rows match by line and choice ID, and each language column such as `fr`, `pt-BR` or `pt_BR` updates that language. Comma, semicolon and tab separated files work. The preview counts new, changed and unchanged translations and unknown IDs before anything changes. Empty cells never remove a translation. If a line got new wording after the file was made, a translation you already have stays, and the import shows both. A line without one takes the translation and shows **Source changed** for review. Translations with broken variables or formatting are left out unless you select **Import these too**. **Undo** reverts an applied import. **Production** filters by language, speaker, text, ID and recording work. Attach or replace a take, audition it and enter the intended length in seconds. Use Edit source for microphone capture in the original language. A changed script or speaker flags attached takes until replaced. Older recordings without a known script are flagged too. Recording sheet exports only visible rows. Takes are stored as project media. Game JSON exports include them as files in `vo/`, and backup downloads embed them. Storyboards carry optional timing hints only.

The Godot add-on includes a [standalone storyboard reader](docs/storyboard-v1.md#godot-reader). Use the Game JSON runtime for quests and conditions.

## Assisted dialogue and staging

Under **Game → Cutscenes → Manuscript**, open **Draft screenplay** to edit the selected scene locally. **Draft dialogue with AI** opens the composer with the current draft. Review context before choosing Generate. Additional manuscript, lore, prior summary and character context start disabled. The provider receives the task, selected passage and standard project prompt including the project title. Accept replaces the draft for preview. Only **Create conversation** adds lines. Discarding the draft leaves your manuscript intact.

In a dialogue line, expand **Triggers and cutscene timeline**. Write cues manually or choose **Suggest staging with AI**. The composer includes the scene title, line, speaker, existing cues and performance notes. Accept shows a validated preview. **Append cues** keeps existing cues and any written emotion. Discard cancels the preview. If you change the line first, generate a fresh suggestion. These actions need a configured provider only when generating.

## Narrative regression checks

Under **Game → Routes**, make a test, name it, select a starting line and append responses. Tests follow IDs even if labels change. Choose a specific final line or **Any ending** for a terminal line or exit. Each replay starts with initial variables and quests. **Run checks** reports the failing step, final state and production work. Expand a result to inspect the line. Run again after changing the game. **Simulate routes** shows example paths and unvisited choices.

With Node and the project dependencies installed, run `node test-narrative.mjs game.json` on a Game JSON export or project JSON. The JSON report includes dialogue excerpts and state, so review it before sharing. Exit 0 means tests passed with no broken branch or quest links, duplicate or blocked starts, trapped states or undecided parts. A start is blocked when nothing in the story ever meets its requirements. Exit 1 indicates an empty game, undecided parts or a check failure. Exit 2 indicates invalid input. Traps that need a repeated conversation, cycles with exits, unreachable content, project continuity notes and production work are advisory. Project continuity requires a full project. Tests save with the project and Game JSON, up to 200 tests with 500 choices each.

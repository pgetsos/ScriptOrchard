# Game authoring and delivery roadmap

## Product boundary

A writer can create, test and export an entire narrative without installing an engine, an AI service or a companion editor. Keep the project as the source for words, speakers, scene references, choices and rules. The cutscene editor owns framing, performances, timing, media and staged routes. Godot owns runtime state, actor bindings, game events and save games. Connect them with Game JSON and [Storyboard JSON v1](storyboard-v1.md). Other engine integrations are outside this release.

Work through the following gates in order. Fix failures and repeat the affected check before starting the next priority. Preserve existing project files, IDs, manual exports, keyboard navigation, offline use and the single-line editor. Use synthetic fixtures, temporary workspaces and isolated Godot projects. Never publish or overwrite a production scene as a test.

## P0 · Write and navigate

### P0.1 · Conversation editor

1. Give the writer a continuous view alongside the line inspector. Start at the selected conversation or create an opening in the current manuscript scene. Show the start point and the number of reachable turns.
2. Walk outgoing choices using stable IDs. Render each reachable line once. Show where responses lead, including shared destinations, loops and endings. Do not mix in disconnected conversations or recurse forever.
3. Edit speaker and dialogue in place. Allow consecutive replies by keyboard and button. Carry forward the source scene, suggest alternating speakers when unambiguous and focus the new turn. Keep a multi-line editor for paragraphs.
4. Write answer labels in context and create new replies or open existing ones. Retain the full inspector for gates, effects, recordings, direction, rewiring and deletion. Never replace an existing branch when adding a turn.
5. Exercise a conversation with a decision, a shared reply and a cycle. Save, reload and verify that the same IDs and effects survive. Test phone width and a short viewport.

### P0.2 · Navigation

Group tools by the writer’s current task. Write contains dialogue and cutscenes. Design contains the graph, story map, state, quests and schedules. Test contains route enumeration and play. Deliver contains localization, production and export. Use named groups on desktop and a native grouped selector with previous and next actions on narrow screens. Keep selection when switching tools. Avoid hidden actions and horizontal scrolling.

### P0.3 · Persistent references

Persist an optional Codex character ID alongside readable fallback text. Only link explicitly chosen characters. Allow free text and detach it from prior links. Preserve scene IDs through edits and exports. Propagate renames by identity, keep fallback names after deletion and flag unresolved references. Surface missing scenes and allow relinking. Keep older name-only projects readable. Include references in storyboards without including Codex descriptions.

**P0 gate** — Typecheck and build, run graph and persistence tests, exercise the writing flow and existing studio, navigation and phone checks in a browser. Check both the grouped navigation and the one-line path. Review a screenshot of the continuous editor.

## P1 · Direction, exchange and the companion editor

### P1.1 · Structured writing

1. Provide an editable screenplay draft seeded from manuscript text. Identify scene and location headings, named speakers, emotion, narration, entrances, action, camera, music, sound, pauses and transitions. Show ambiguous or malformed commands with their line numbers.
2. Present a shot preview before conversion. Carry cues in order to the corresponding turn. Keep trailing action beats and original manuscript text. Explicitly apply a conversion as a new linked exchange. Do not assume a particular cast or set.
3. Persist direction on the line. Let writers edit timed cues and the emotional performance in the inspector. Export typed directions and timing markers, with seconds, text and optional actor identity. Validate bounds. Provide a linear text interchange for compatible readers.
4. Inspect the exported sequence with a separate reader. Missing scenery should not prevent a text-only preview. Block loss of conditional gameplay when converting branches.

### P1.2 · Two-way synchronization

1. Keep file upload, preview and download available. Add an optional local Desktop Bridge exchange for a configured project. Use a fixed exchange location and explicit read/write actions. Enforce owner access, origin checks, file bounds and stale-write checks. No cloud path entry or unattended writes.
2. Tag exported dialogue with a baseline for change detection. Compare source, incoming text and baseline by line ID, then unique key for legacy data. Detect stale IDs, differing repeated shots, additions, unchanged lines and conflicts. Never bind a stale ID to a new line by name.
3. Let writers choose which incoming lines to accept and see original and staged wording. Keep the local version when declined. Recheck source on apply. Keep staged order, UID, media, timing, actors, routes and unknown fields. Refresh a copy. Reject a changed destination and require reloading it.
4. Test disagreements edit-by-edit including an intervening external save, stale and duplicate keys, invalid input and recording references. Verify that only chosen dialogue changes reach the authoring project.

### P1.3 · Independent editor integration

Document the exchange contract, paths, optional keys, direction vocabulary, ownership and fallback rules. Exercise the exported JSON and screenplay with the companion reader. Preserve unrecognized editor data. The separate editor's distribution, rendering and game content remain external.

**P1 gate** — Build, run parser, conflict, preservation and bridge tests. Exercise conversion, incoming selection, download and stale file protection. Check the public example with a Godot reader. No silent replacement of external changes.

## P2 · Production, localization and Godot

### P2.1 · Voice and translation review

1. Give production a searchable queue by speaker, locale and work remaining. Include source text, current script, status, duration and a path to the line inspector. Keep alternate language work independent.
2. Approve only present wording. Record the approved source and localized value, invalidate on source or translation edits, and distinguish missing, review and approved strings. Include player choices.
3. Support language-specific takes, replay, retake status and timing. Track the exact script used for a take and flag stale audio. Enforce audio format, per-take and project limits. Keep private audio out of default storyboard exports.
4. Export a recording sheet with stable IDs, speaker, locale, script, direction, seconds, approval and take status. Quote CSV safely. Include timing hints without overwriting authored shot duration.
5. Exercise approval, editing after approval, media attachment and changed text, multilingual fallback and project reload. Verify source and localized states remain independent.

### P2.2 · Godot adapter SDK

Ship a reusable Godot 4 reader with the downloadable add-on and document its methods. Read standalone storyboards, identify actors and physical shots independently, emit direction and line events, resolve translations, display choice labels and traverse routes by ID. Reject malformed or dangling references. Keep conditional gameplay under the existing Game JSON runtime. Supply an executable headless example that loads files, selects a localized branch and verifies termination and failure handling. Keep the existing import and direct game sync working.

**P2 gate** — Build, run unit and production browser checks. Inspect the downloaded archive, run Godot headlessly against a public fixture, verify compatibility with the editor and exercise missing or changed production data.

## P3 · Assisted authoring and repeatable verification

### P3.1 · Optional AI

1. Reuse the configured composition flow for scene-to-dialogue conversion. Send the selected draft with explicit syntax and fidelity constraints. Return a reviewable script and allow revision or dismissal before creating lines.
2. Offer staging suggestions for a chosen turn with speaker, scene context and permitted cue types. Require validated data, preview before applying, preserve existing cues and reject stale suggestions. No automatic external requests.
3. Provide a deterministic local path for the same writing and staging work. Test with synthetic model output including malformed proposals, excessive timing, changed source and explicit cancellation. Avoid claiming live-provider results when testing a fixture.

### P3.2 · Automated narrative tests

Build on route simulation to check entry points, reachable lines, choices, dead ends, cycles, ending expectations and production readiness. Add reusable authored test cases with a start ID, ordered choice IDs and expected outcome. Replay against the actual rule evaluator. Report failed step, missing references, blocked decisions and final state. Offer links back to offending dialogue. Mark bounded searches as partial. Make results machine-readable for unattended regression checks.

**P3 and final gate** — Run the complete production build, unit suite, browser suite and Godot checks. Verify sample projects without external credentials, documentation, package contents, source manifest and game independence. Record actual verification and any external limitations. Keep release publication separate from implementation.

## Verification record · 15 December 2026

Each priority was checked before starting the next. The counts below are cumulative unit suite sizes at each gate. The workflows ran in Chrome with temporary workspaces.

| Gate | Implementation | Checks completed |
| --- | --- | --- |
| P0 | Conversation editing, references and grouped navigation | Production build, 36 unit tests and four browser workflows covering conversation editing, mobile, workspace navigation and studio tools. Reviewed desktop and phone layouts. |
| P1 | Screenplay, direction and storyboard exchange | Production build, 38 unit tests and two browser workflows covering scene conversion, staged refresh, incoming edits, backups and stale writes. The independent reader accepted manuscript, conversation and public example JSON and parsed the screenplay sample. |
| P2 | Translation review, recording queue and Godot reader | Production build, 39 unit tests and three browser workflows covering production, bridge and studio features. Extracted the actual downloaded add-on. Ran the Godot reader with localized choices, actors, directions, fallback, termination and invalid data. |
| P3 | Optional authoring assistance, saved scenarios and CLI | Production build, 43 unit tests, all eight Playwright workflows and both Godot readers. Tested cancellation, malformed suggestions, stale changes, failed and successful paths, report downloads, CLI exit codes and reload. Rebuilt and repeated the unit suite and cutscene workflow after the final phone layout adjustment. |

### How to repeat the checks

1. Install the project dependencies with `npm ci`. Run `npm run build`, `npm test` and `npm run e2e`. Set `PW_BROWSER` to an installed Chrome executable if needed. Set `QA_SHOTS` to an empty output folder to retain screenshots and the downloaded add-on.
2. Follow the [Godot example](storyboard-v1.md#godot-reader) using the exported add-on. The independent editor can also open the example without game assets. Try both routes, add staging, edit dialogue in the writing project, refresh the staged file and compare the non-dialogue fields.
3. For an automated project check, export Game JSON and run `node test-narrative.mjs game.json`. See [the guide](../GUIDE.md#narrative-regression-checks) for report scope and exit codes.
4. Check the source archive against the manifest and inspect public files for local paths, private project identifiers and content before publishing.

### Scope of the results

Godot 4.8 was exercised headlessly on Windows. The sandbox reported a certificate store warning during startup. The tests used local files. They cover parsing, data preservation and playback decisions. In-game rendering, asset bindings and timing still need review in the consuming project. Browser AI checks used deterministic responses without paid provider calls. No public release, installer signing or companion distribution was performed.

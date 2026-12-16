# Game workspace implementation and acceptance plan

Baseline 9f536cd. The goal is to let writers follow a scene through dialogue, story logic, playtesting, direction and delivery without re-entering the same information. Retain the current themes, serif writing face, purple action colour, stable IDs, viewer restrictions, offline support, Godot bridge and portable JSON. Keep project names, paths and artwork out of the product. No engine-specific editor dependency. No automatic external publishing.

## Implementation order

Wave 1 establishes the authoring workspace. Work packages 01–04 can proceed in parallel because they share only the existing Game, Line, CutSource and Studio interfaces. Check types, targeted behaviour and representative layouts before integrating the next wave. Wave 2 connects 05–08 to those views. Each package checks its own work. The release gate reruns the combined checks and independently audits the result.

### 01 · Workspace and controls · P0

1. Replace the twelve simultaneous destinations with Write, Design, Playtest and Deliver, keeping only the active group's tools visible. Remember each group's destination. Preserve deep links, search, mobile section picker, viewer rights and a clear way to reach each route.
2. Keep the line navigator on the left grouped by scene and conversation, a central writing surface and a right inspector. Persist widths and collapse preferences locally. Support drag, arrow keys, Home/End, sensible bounds, small screens and a reset. Keep the line inspector reachable from every view and restore text focus after closing it.
3. Give Conversation, Script and Flowchart a consistent switch. Default new writers to Conversation. Keep explicit line editing and the full set of existing actions. Preserve the active line, conversation start, manual preview start and meaningful back navigation. Label project export and game delivery distinctly.
4. Fix clipped native select text throughout the app. Make focus, pressed, loading, danger, empty and error states legible in all themes. Add compact and comfortable spacing. Use a writing focus mode and an accessible phone details sheet. Keep text above fixed bars and collapse secondary navigation during input.
5. Check every group by pointer, keyboard, search and mobile select. Verify at 375, 390, tablet and desktop widths. Resize and reopen panels. Check Escape, tab order, search, scroll, long labels, scaling and saved preferences. Preserve ability to create and delete in the detailed editor.

### 02 · Dialogue authoring · P0

1. Render editable Script and Conversation views from the same IDs and fields. In Script, prioritize speaker and prose. In Conversation, show answers, branch destinations, joins and compact automatic transitions. Keep technical properties in Inspect.
2. Support linked portraits, deterministic speaker colour with text labels, suggestions from prior turns, keyboard entry of turns, choices and directions, inline emotion and stage cues, estimated reading time and collapsing branches. Preserve externally supplied labels, conditions, links and localized text.
3. Make /choice, /camera, /wait and /condition discoverable and functional. Allow cancelling commands without erasing prose. Provide a pointer-accessible equivalent. Follow selected branches, show missing links and avoid looping indefinitely. Sync index selection and current focus independently of the opening line.
4. Check alternating speakers, aliases, a decision, automatic handoff, rejoin, loop, dangling edge, Unicode, keyboard shortcuts, dirty edits, reload and a read-only viewer.

### 03 · Graph · P1

1. Use available height and add fullscreen, pan/zoom, fit and a minimap for overflow. Preserve manual positions through automatic layout. Keep responsive controls accessible.
2. Connect by drag or keyboard, edit inline by double click or button, multi-select, duplicate with fresh identifiers and remapped internal links, and move groups. Never duplicate a unique runtime entry key. Support folding sections without damaging stored lines.
3. Differentiate choices, rules, events, jumps and endings with words or shapes. Trace ancestors and descendants safely through cycles. Mark broken and unreachable nodes. Display playback path and current position from the shared play session.
4. Test connect, keyboard equivalent, moves, duplication, layout reset, fold, loop and selection. Check viewer safety and persistence.

### 04 · Screenplay and storyboard exchange · P1

1. Replace the narrow drafting column with paired, independently usable draft and preview surfaces. Sync selection and scroll both ways. Offer character, emotion and cue insertion for camera, movement, music, sound and waits. Report invalid cues near the input. Preserve the existing parser and AI review.
2. Show connected dialogue, manuscript, timing estimates, branches, speaker, placeholders for missing staging and a route back to source. Keep visual staging, animation, precise timing and audio mixing in the external editor. Preserve disconnected JSON download and connected Godot handoff.
3. Compare project and incoming wording side by side with word changes, status for new, unmatched, removed and conflicting items, explicit keep/use decisions, outgoing preview, safe batch acceptance, stale-change protection, history and Undo. Keep staging, IDs, routes and translations intact. Distinguish unverifiable revisions from confirmed changes.
4. Check draft to preview to conversation to file, update from an edited file, accept/cancel/undo, stale inputs, invalid files, connected stage and viewer restrictions. Inspect narrow and wide layouts.

### 05 · Play and debug · P1

1. Share a play session between player, debug, editing and graph. Offer a clean player view with portraits, optional typewriter and skip, voice replay, available background and scene art, narrative context and branching choices. Respect reduced motion and stop sound on transition.
2. Give the developer view live state deltas, quests, conditions and reasons, stable IDs, ordered history, step back, overrides, restart and replay. Keep changes out of the manuscript and production state. Edit the active line, resume at that line and recover if it was removed.
3. Save a path as a narrative test with an expected outcome. Navigate from failures to their source. Separate story results from production gaps.
4. Verify a blocked response, temporary override, effects, a branch, rewind, edit and resume, saving a replayable route, read-only simulation and graph highlighting.

### 06 · Scene connections · P2

1. Surface a scene overview from the manuscript and workspace. Link cast, place, manuscript, dialogue, cutscenes, quests, unresolved work and location-appropriate editing. Follow stable IDs through renames.
2. Extend Codex with dialogue browsing, voice context and relationship history. Enable timeline filters by cast, location and storyline. Show relationship kinds and how connections change over time, without inventing historical facts.
3. Support moving story beats with keyboard alternatives, narrative dependencies, pacing overlays for duration, tone/tension, choices and length, and indicators for open or overdue setups. Validate new optional data and keep old projects working.
4. Verify multi-scene navigation, filters, edits, historical records, dependency safety, viewer permissions and save/reload.

### 07 · Mobile and preferences · P0/P2

1. Reuse shared controls, compact headings and thumb-friendly touch targets. Handle narrow layouts, virtual keyboard viewport changes, safe-area insets, scroll-to-focus and return to the originating control. Separate incidental settings from the writing path.
2. Verify keyboard activation, focus indicators, accessible names, error recovery, text enlargement, long labels, contrast and absence of horizontal page overflow across representative layouts. Record limits of emulated hardware testing.

### 08 · Readiness · P2

1. Add a Deliver overview and palette destination. Compute real counts for incomplete conversations, missing links, unreachable dialogue, translation gaps, absent or stale takes, unverified or stale storyboards, Godot references and failed narrative tests.
2. Separate blockers from review items and unknown external state. Distinguish an intentional ending from a dangling link. Support filtering and direct navigation to each affected line, language, test, shot or export setting. Recompute after changes and preserve existing export validation.
3. Check clean, partial and broken projects. Validate counts and drill-downs after fixes, including an unconnected bridge and unknown storyboard state.

## Final acceptance and audit

- Update the guide, tests and explicit source and Docker manifests together. Keep the source archive reproducible and exclude personal data and build products.
- Build a clean release candidate. Run type checks, unit, migration, schema, graph, storyboard, packaging and existing browser suites plus new acceptance paths across Chromium, Firefox and WebKit. Use disposable projects only.
- Examine actual desktop and phone captures for hierarchy, overflow, clipped labels, focus, selection and keyboard-only paths. Exercise a long graph and a viewer. Recheck data integrity, no accidental publication and backward compatibility.
- Compare each requirement above to code and observed behaviour. Track shortcomings, correct findings, retest changed paths and rerun combined checks. Record test evidence, residual limits and the exact code state. Do not equate synthetic UI tests with a hardware or assistive technology certification.

## Implementation and verification record

The following checks exercise the integrated application. The relevant tests live under `tests/`. Use the source manifest from the same checkout as the build. Run `npm run build`, `npm test` and `npm run e2e -- --browser=all` with the project dependencies and Playwright engines installed. The browser suite uses local ports and disposable workspaces. Keep the default single worker on a busy machine.

| Package | Implementation | Evidence and regression checks |
| --- | --- | --- |
| 01 | Game, Sections, GameLayout, Palette and store | editing.spec checks navigation, defaults, resizable separators, persisted settings, focus, selection and reset. studio.spec and workspace.spec cover existing workflows. |
| 02 | Conversation, author and the shared inspector | author.test checks branching, handoffs, speaker identity and cue placement. editing.spec follows a three-turn conversation, collapses a branch, switches text views, inserts a camera cue, inspects conditions, cancels and reloads. |
| 03 | GameTools and chart | canvas.test and playtest.spec cover graph edits, path tracing, remapping, keyboard and pointer connections. editing.spec opens an 80-line graph as a viewer, uses fullscreen, zoom and minimap controls, then checks the unchanged project revision and contents. |
| 04 | ScreenplayDesk, Cutscenes, screenplay, storyboard and exchange | exchange.test includes repeated shot IDs with incompatible baselines in both orders. cutscenes.spec, readiness.spec and release.spec exercise draft conversion, preview, history, file round trips, version checks, cancellation, acceptance, undo and a disposable bridge folder. |
| 05 | Playtest, playSession, NarrativeTests and Events | playSession.test and playtest.spec exercise gates, overrides, replay, state restoration, edit and resume with the same playback preferences, graph highlighting, saving a test and running it. |
| 06 | SceneOverview, scenes, StoryLab, Relations, Codex, Planning, Writing and schema | scenes.test and scenes.spec check dependencies, beat order, timing, timeline filters, relationship snapshots, setup deadlines and persistence. Optional fields preserve older projects. |
| 07 | workbench, responsive component styles and shared form controls | editing.spec, mobile.spec and quality.spec cover the desktop workflow, phone and tablet widths, enlarged text, keyboard navigation, reduced motion, accessibility and offline recovery alongside release.spec. |
| 08 | Readiness, server readiness checks and Production | readiness.test and readiness.spec cover clean, broken and uncertain data, filters, links into specific work, staged-file continuity and follow-up checks. |

### Findings addressed during integration

- Prevent a turn's new controls from moving a button before click activation. Keep mobile navigation still on blur and use the visual viewport to respond to the software keyboard.
- Keep the spoken line visible below the sticky header. Restore the selected text after closing details. Give the inline answer and the inspector separate field IDs.
- Make the project export destination distinct and collapse its label on a phone. Match accessible names to visible line and graph labels. Disable editing controls for viewers while retaining navigation and simulation.
- Preserve preview settings across an edit. Exclude repeated shots with incompatible baselines from batch approval. Keep staged data when visiting another tool and clear it on project replacement.
- Inspect captured layouts and run populated accessibility scans in Midnight and Paper. The additional Chromium audit covered twelve combinations of view, theme and screen size, including phone screenplay, scene and readiness views. No automatic violations or horizontal workspace overflow remained in that sample.

The browser checks use simulated viewports and local data. They do not certify physical keyboards, assistive technology, or playback inside an external Godot editor. Use the generated source archive for file-by-file comparison with the manifest when reviewing a build.

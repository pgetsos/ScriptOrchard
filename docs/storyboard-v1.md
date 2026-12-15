# Script Orchard storyboard JSON v1

A storyboard describes a sequence of shots. It can start as a manuscript scene or a conversation. A cutscene editor adds staging, and a game decides when to run the sequence. No specific engine, project folder, cast, artwork or remote service is required.

Use **Game → Cutscenes** to create or refresh a file. Use [Game JSON](../GUIDE.md#godot-projects) for executable dialogue rules, state and quests. Both formats use version 1. Identify a storyboard by its nonempty `shots` array.

## Example

The first shot offers a choice. Waiting leads to the second shot. Leaving ends the sequence. A renderer can present French wording while keeping the same destinations.

```json
{
  "version": 1,
  "shots": [
    {
      "uid": "line_61",
      "orchardLine": "a",
      "orchardScene": "station",
      "key": "station.arrival",
      "speaker": "Nell",
      "text": "Will you wait?",
      "translations": { "fr": { "speaker": "Nell", "text": "Tu attends ?" } },
      "duration": 3,
      "auto": false,
      "go": "END",
      "routes": [
        {
          "loc_id": "choice_62",
          "label": "Wait",
          "translations": { "fr": { "speaker": "", "text": "Attendre" } },
          "dest": "line_63",
          "flag": "",
          "equals": ""
        },
        {
          "loc_id": "choice_64",
          "label": "Leave",
          "translations": { "fr": { "speaker": "", "text": "Partir" } },
          "dest": "END",
          "flag": "",
          "equals": ""
        }
      ]
    },
    {
      "uid": "line_63",
      "orchardLine": "c",
      "orchardScene": "station",
      "speaker": "Nell",
      "text": "Here comes the train.",
      "duration": 3,
      "auto": false,
      "go": "END"
    }
  ]
}
```

## Reading a storyboard

Start at the first shot. Treat IDs as opaque strings. Keep them intact through save, reorder and export. A receiver should validate IDs, destinations and any editor-specific fields before playback.

| Field | Meaning |
| --- | --- |
| `uid` | Shot identity within a file. Use unique IDs and reserve `END`. Old files may lack IDs. Assign them before creating links. |
| `orchardScene` | Optional source scene ID for context. Multiple shots can share it. A manuscript shot's position is local to this export and cannot identify a paragraph after editing. |
| `orchardLine` | Source dialogue ID used for refresh. Several shots can refer to the same line. A new shot with distinct dialogue needs a distinct source line. |
| `key` | Optional runtime lookup name, corresponding to a line's Start name. Empty means play embedded wording. For missing lookups, fall back to embedded text. |
| `speaker`, `text`, `title` | Embedded line, speaker and optional editor title. An empty speaker means narration. A staged visual beat may have no text. |
| `translations` | Locale map on a shot or route. Entries contain `text` and `speaker`. Script Orchard writes locale separators as underscores, for example `pt_BR`. Readers can try the exact locale, then its language, then original wording. |
| `duration`, `auto` | Duration in seconds and whether to advance automatically. New exports use a reading-time estimate with manual advance. |
| `go` | Default next shot UID, `END` to finish, or empty or absent for the next shot in file order. Reaching the end of the array finishes playback. |
| `routes` | Player answers. Use `label` for original wording and `dest` for the destination. The optional `loc_id` identifies an answer independently of its position or displayed language. New exports set `flag` and `equals` to empty strings. |
| `clips` | Optional timing data. Script Orchard exports cues as `Marker` clips with a label in `value`, start time in `at` and length in `span`, in seconds. Other clip fields are editor metadata. Markers do not run game actions. |

When answers are available, wait for the player to choose one and follow its destination. Otherwise follow `go`. An untranslated single Continue link can be represented directly by `go`. Branches can rejoin or loop. Use a visited set for graph traversal. Never select a destination by translated text.

## Refreshing a staged copy

1. Match `orchardLine` exactly. If that ID is absent, try a unique Start name matching `key`. A stale ID stays unmatched even when another line now owns its key.
2. Update the matched speaker, text and supplied translations. Retain other locales, localized speaker overrides, recording references and editor metadata. Keep deliberately empty runtime keys empty.
3. Refresh choice translations only when the exported choice ID and original answer label still agree. Keep the staged wording and destinations. Review warnings about renamed or removed choices. Older routes without choice IDs retain their translations.
4. Save a new file. Preserve unrelated fields, including staging, assets and unrecognized extensions. Use the editor to review timing, wrapping and media after text changes.

Script Orchard checks the version, shot list and relevant dialogue fields. It does not validate engine resources, interpret arbitrary events or fetch media from a file. Its import action creates independent lines from new keys. It does not reconstruct a game graph from staged routes.

## Implementing an adapter

Keep project paths, actor bindings, artwork, camera presets, audio resolution and game events in the consuming app. Use a configurable source for optional runtime dialogue. For the bundled Godot integration the default game file is `res://script_orchard_generated/game.json`. A standalone editor should also be able to open the storyboard with only embedded text.

To test a reader, open the example without an external project, choose both answers in each locale, then reorder the answers. Check that the selected destinations still agree. Save a staged copy with custom fields and verify that a dialogue refresh preserves them. Changes that alter existing field semantics require a new format version.

## Direction and update metadata

* `orchardCharacter` is the optional source character ID. A consumer maps it to its own actor or uses the displayed speaker. Scene and actor IDs do not identify artwork.
* `orchardDirection` carries `emotion` and ordered `cues`. Each cue has `kind`, `at` in seconds and a string `value`. Kinds include Location, Entrance, Action, Camera, Animation, Music, Sound effect, Pause, Transition, Dialogue and Event. A Pause advances the screenplay cursor in seconds. Markers provide a timeline fallback for readers that do not interpret these fields. Do not execute arbitrary strings.
* `orchardBase` stores the last exported speaker and wording as a JSON-encoded pair. Preserve it when changing a shot in another editor. Script Orchard compares the pair against both versions. Identical versions and local-only edits need no import. An incoming change is marked as external, conflicting, unversioned or repeated. New exports and refreshed copies establish a new baseline. A file may include earlier wording until refreshed.
* Only accepted speaker and text changes flow back into existing lines. Route edits and translation overrides stay in the staged file. Key-based import of new lines also includes their translations. Time and direction changes belong in a new export or the external editor.

## Godot reader

Extract the add-on in the project root. Connect signals before loading. A successful load starts the first shot. An invalid load returns false and keeps the previous playback. The reader needs unique shot IDs and valid links. It rejects conditional routes. It emits data for the host to render and does not play media or advance a timer.

```gdscript
var book = preload("res://addons/script_orchard/storyboard.gd").new()
func _ready():
    book.shot_started.connect(func(uid, line_id, actor_id): print(uid, line_id, actor_id))
    book.direction.connect(func(uid, instructions): print(uid, instructions))
    book.finished.connect(func(): print("Done"))
    if book.load_book("res://example.json"):
        print(book.current("fr"))
        book.choose("choice_62")
        book.advance()
```

Use `begin()` to restart or `begin(uid)` to jump. Display `current(locale)` and pass the chosen route's `loc_id` to `choose`. Legacy answers without IDs receive temporary positional IDs. Use `advance()` only for shots without answers. An empty dictionary means playback ended. Optional `orchardTiming` maps source and language codes to recording lengths in seconds. Hints never replace staged duration. To test, save the example above as example.json in an empty Godot project, extract the add-on, copy tests/storyboard.gd to the project root and run `godot --headless --script storyboard.gd`.

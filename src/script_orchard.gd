# SPDX-License-Identifier: AGPL-3.0-only
# Script Orchard JSON v1. Use load_game(), current(locale), choose(id), advance(), begin().
# Read and change state with get_var/set_var/add_var and the quest queries.
# Keys: variables and quests accept their optional code key or their ID.
# Recordings: load_voice(current().audio) returns an AudioStream or null.
extends RefCounted

## The story arrived at a line through begin, enter, trigger, choose or advance.
signal line_started(line_id: String)
## A player choice or handoff was taken from line_id.
signal choice_made(choice_id: String, line_id: String)
## A choice, reward or setter changed a variable. key is its code key or ID.
signal variable_changed(key: String, old_value: float, new_value: float)
signal quest_completed(key: String)
signal quest_failed(key: String)
## A choice without a destination, or advance() on an ending, left line_id.
signal conversation_ended(line_id: String)

## Version of the dictionary written by snapshot().
const SAVE_FORMAT := 1

var schedule := []
var failed := {}
var lines := {}
var quests := {}
var initial := {}
var values := {}
var completed := {}
var at := ""
var entry_points := {}
var variable_info := {}
var variable_keys := {}
var quest_keys := {}
var speaker_names := {}
var first := ""
var consequence := ""
var reward := ""
## The export's revision, saved with snapshot() to identify the story build.
var revision := ""
## Why the last call failed. Empty after a successful call.
var last_error := ""
## Folder of the loaded game.json. Recordings ("vo/…") resolve against it.
var folder := ""

func _fail(message: String) -> bool:
    last_error = message
    return false

func load_game(path: String) -> bool:
    last_error = ""
    if not FileAccess.file_exists(path):
        return _fail("Cannot find " + path + ".")
    var data = JSON.parse_string(FileAccess.get_file_as_string(path))
    if not data is Dictionary or data.get("version") != 1:
        return _fail("This is not a Script Orchard Game JSON file (version 1).")
    for field in ["lines", "quests", "variables"]:
        if not data.get(field) is Array:
            return _fail("The file has no " + field + " list.")
    if data.lines.is_empty():
        return _fail("The file has no dialogue lines.")
    var new_entries := {}
    var new_lines := {}
    var new_quests := {}
    var new_values := {}
    var new_info := {}
    var new_variable_keys := {}
    var new_quest_keys := {}
    for item in data.lines:
        if not item is Dictionary or not item.has("id") or not item.get("choices") is Array:
            return _fail("A dialogue line is malformed.")
        if not item.id is String or item.id == "" or new_lines.has(item.id) or not item.get("entry", "") is String:
            return _fail("A line ID is empty or repeated: " + str(item.get("id", "")) + ".")
        var label: String = item.get("entry", "").strip_edges()
        if label:
            if new_entries.has(label):
                return _fail("Start name \"%s\" is used by lines %s and %s. Give each start a unique name in Script Orchard and export again." % [label, new_entries[label], item.id])
            new_entries[label] = item.id
        new_lines[item.id] = item
    for item in data.quests:
        if not item is Dictionary or not item.has("id"):
            return _fail("A quest is malformed.")
        new_quests[item.id] = item
        _index_key(new_quest_keys, item, "quest")
    for item in data.variables:
        if not item is Dictionary or not item.has("id") or not item.has("initial"):
            return _fail("A variable is malformed.")
        new_values[item.id] = item.initial
        new_info[item.id] = item
        _index_key(new_variable_keys, item, "variable")
    schedule = data.get("schedule", [])
    lines = new_lines
    quests = new_quests
    initial = new_values
    entry_points = new_entries
    variable_info = new_info
    speaker_names = _names(data.get("speakers", []))
    variable_keys = new_variable_keys
    quest_keys = new_quest_keys
    revision = str(data.get("revision", ""))
    folder = path.get_base_dir()
    first = data.lines[0].id if entry_points.is_empty() else entry_points.values()[0]
    _begin("")
    last_error = ""
    return true

# Translated names by the name that lines use.
func _names(list) -> Dictionary:
    var names := {}
    if list is Array:
        for item in list:
            if item is Dictionary and item.get("text") is String and item.get("translations") is Dictionary and not names.has(item.text):
                names[item.text] = item
    return names

func _index_key(index: Dictionary, item: Dictionary, kind: String) -> void:
    var key = item.get("key", "")
    if not key is String or key == "":
        return
    if index.has(key):
        push_warning("Script Orchard: %s key \"%s\" is repeated. Using the first." % [kind, key])
        return
    index[key] = item.id

## Resets state and starts at the first line, a start name or a line ID.
func begin(line_id := "") -> bool:
    if not _begin(line_id):
        return false
    line_started.emit(at)
    return true

func _begin(line_id: String) -> bool:
    last_error = ""
    var start := first if line_id.is_empty() else str(entry_points.get(line_id, line_id))
    if not lines.has(start):
        return _fail("Unknown start " + line_id + ".")
    at = start
    values = initial.duplicate()
    completed.clear()
    failed.clear()
    _failures()
    reward = ""
    consequence = ""
    if not _meets(lines[start].get("requirements", [])):
        at = ""
        return _fail("The requirements of the start line are not met.")
    return true

# Every item must hold. {"any": [...]} holds when one of its comparisons does.
func _meets(conditions: Array) -> bool:
    for condition in conditions:
        if not condition is Dictionary:
            return false
        if condition.has("any"):
            var group = condition.get("any")
            if not group is Array:
                return false
            var matched := false
            for option in group:
                if option is Dictionary and _compare(option):
                    matched = true
                    break
            if not matched:
                return false
        elif not _compare(condition):
            return false
    return true

func _compare(condition: Dictionary) -> bool:
    if not values.has(condition.get("variable")):
        return false
    var a = values[condition.variable]
    var b = condition.get("value")
    if not (a is int or a is float) or not (b is int or b is float):
        return false
    # Numbers that differ only by binary rounding are equal, as in Script Orchard.
    var same: bool = a == b or absf(a - b) < maxf(1e-9, 1e-12 * maxf(absf(a), absf(b)))
    match condition.get("op"):
        "=": return same
        "!=": return not same
        "<": return a < b and not same
        "<=": return a < b or same
        ">": return a > b and not same
        ">=": return a > b or same
    return false

func _eligible(choice: Dictionary) -> bool:
    if not _allowed(choice): return false
    var prev := values
    values = prev.duplicate()
    for change in choice.effects + quests.get(choice.quest, {}).get("effects", []):
        if not values.has(change.variable):
            values = prev
            return false
        values[change.variable] = change.value + (values[change.variable] if change.op == "add" else 0)
    var ok := _meets(lines.get(choice.target, {}).get("requirements", []))
    values = prev
    return ok

func _allowed(choice: Dictionary) -> bool:
    if choice.target != "" and not lines.has(choice.target):
        return false
    if not _meets(choice.conditions):
        return false
    if choice.quest == "":
        return true
    if completed.has(choice.quest) or not quests.has(choice.quest):
        return false
    var quest = quests[choice.quest]
    if failed.has(choice.quest): return false
    for step in quest.get("steps", []):
        if not step.optional and not _meets(step.conditions): return false
    for dep in quest.dependencies:
        if not completed.has(dep):
            return false
    return _meets(quest.conditions)

# A handoff between NPC lines: the line's only choice, marked "auto". Older
# exports wrote it as an unconditional choice labelled "Continue".
func _handoff(line: Dictionary) -> Dictionary:
    var options: Array = line.get("choices", [])
    if options.size() != 1 or not options[0] is Dictionary:
        return {}
    var option: Dictionary = options[0]
    if option.get("auto") is bool:
        return option if option.auto else {}
    var legacy: bool = (option.get("text") == "Continue" and option.get("conditions", []).is_empty()
        and option.get("effects", []).is_empty() and option.get("quest", "") == "")
    return option if legacy else {}

# Game JSON uses BCP 47 tags. Godot normally supplies underscore-separated locales.
func _language(item: Dictionary, locale: String) -> String:
    if locale.is_empty(): return ""
    var translations: Dictionary = item.get("translations", {})
    var tag := locale.replace("_", "-").to_lower()
    for candidate in [tag, tag.get_slice("-", 0)]:
        for code in translations:
            if code.replace("_", "-").to_lower() == candidate and not str(translations[code]).strip_edges().is_empty():
                return code
    return ""

func _localized(item: Dictionary, locale: String) -> String:
    var code := _language(item, locale)
    return item.text if code.is_empty() else item.translations[code]

## A speaker's name in a language, or the name as it is without a translation.
func speaker_name(speaker: String, locale := "") -> String:
    return _localized(speaker_names[speaker], locale) if speaker_names.has(speaker) else speaker

## The current line. "speaker" is the same in every language, so it can pick a
## portrait; show "speaker_name" to the player. "auto" is true when advance()
## continues to the next line without a player choice; show your own Next then.
func current(locale := "") -> Dictionary:
    if not lines.has(at):
        return {}
    var line = lines[at]
    var options := []
    var handoff := _handoff(line)
    if handoff.is_empty():
        for option in line.choices:
            if _eligible(option):
                options.append({"id": option.id, "text": _localized(option, locale)})
    var code := _language(line, locale)
    var wording: String = line.text if code == "" else line.translations[code]
    var take: Dictionary = line.get("takes", {}).get(code, {})
    var audio: String = line.get("audio", "") if code == "" else take.get("audio", "")
    var stale: bool = not audio.is_empty() and (take.get("script") != wording or take.get("speaker") != line.speaker)
    return {"id": at, "speaker": line.speaker, "speaker_name": speaker_name(line.speaker, locale), "text": wording,
        "character": line.get("character", ""), "scene": line.get("scene", ""), "locale": code,
        "seconds": take.get("seconds", 0), "audio_stale": stale,
        "choices": options, "ending": line.choices.is_empty(), "auto": not handoff.is_empty() and _eligible(handoff),
        "sequence": line.get("sequence", []), "cue": line.get("cue", ""), "animation": line.get("animation", ""),
        "direction": line.get("direction", ""), "audio": audio, "voice": voice_path(audio),
        "emotion": line.get("emotion", "")}

## The file of a recording named in the export, or "" when there is none.
## Exports keep recordings beside game.json, such as "vo/<line>.<locale>.wav".
func voice_path(audio: String) -> String:
    if audio.is_empty() or audio.contains("..") or audio.contains(":") or audio.begins_with("/"):
        return ""
    return folder.path_join(audio)

## Loads a recording from current().audio, or returns null. Imported files
## (every res:// file in an exported game) load as resources; other files,
## such as a story under user://, are read directly.
func load_voice(audio: String) -> AudioStream:
    var path := voice_path(audio)
    if path.is_empty():
        return null
    if ResourceLoader.exists(path):
        var imported := load(path) as AudioStream
        if imported:
            return imported
    if not FileAccess.file_exists(path):
        return null
    match path.get_extension().to_lower():
        "wav":
            return AudioStreamWAV.load_from_file(path)
        "ogg":
            return AudioStreamOggVorbis.load_from_file(path)
        "mp3":
            var mp3 := AudioStreamMP3.new()
            mp3.data = FileAccess.get_file_as_bytes(path)
            return mp3
    return null

## Takes a player choice by ID. Also accepts a handoff's ID.
func choose(choice_id: String) -> bool:
    last_error = ""
    if not lines.has(at):
        return _fail("No conversation is active.")
    for option in lines[at].choices:
        if option.id != choice_id:
            continue
        if not _eligible(option):
            return _fail("That choice is not available now.")
        return _take(option)
    return _fail("The current line has no choice " + choice_id + ".")

## Continues without a player choice: follows a handoff to the next line, or
## leaves the conversation at an ending.
func advance() -> bool:
    last_error = ""
    if not lines.has(at):
        return _fail("No conversation is active.")
    var line: Dictionary = lines[at]
    if line.choices.is_empty():
        var ended := at
        at = ""
        conversation_ended.emit(ended)
        return true
    var handoff := _handoff(line)
    if handoff.is_empty():
        return _fail("This line needs a player choice.")
    if not _eligible(handoff):
        return _fail("The conditions on this handoff are not met.")
    return _take(handoff)

# Apply a choice, then report it once the whole state is consistent.
func _take(option: Dictionary) -> bool:
    var quest: Dictionary = quests.get(option.quest, {})
    var next := values.duplicate()
    for change in option.effects + quest.get("effects", []):
        if not next.has(change.variable):
            return _fail("A choice effect uses a missing variable.")
        next[change.variable] = change.value + (next[change.variable] if change.op == "add" else 0)
    var from := at
    var before := values
    values = next
    reward = quest.get("rewards", "")
    consequence = option.consequence
    if not quest.is_empty():
        completed[option.quest] = true
    var lost := _failures()
    at = option.target
    choice_made.emit(option.id, from)
    _announce(before)
    if not quest.is_empty():
        quest_completed.emit(_quest_name(option.quest))
    for key in lost:
        quest_failed.emit(_quest_name(key))
    if at.is_empty():
        conversation_ended.emit(from)
    else:
        line_started.emit(at)
    return true

func _announce(before: Dictionary) -> void:
    for key in values:
        if before.get(key) != values[key]:
            variable_changed.emit(_variable_name(key), float(before.get(key, 0)), float(values[key]))

func _variable_id(key_or_id: String) -> String:
    if variable_info.has(key_or_id):
        return key_or_id
    return variable_keys.get(key_or_id, "")

func _quest_id(key_or_id: String) -> String:
    if quests.has(key_or_id):
        return key_or_id
    return quest_keys.get(key_or_id, "")

func _variable_name(id: String) -> String:
    var key = variable_info.get(id, {}).get("key", "")
    return key if key is String and key != "" else id

func _quest_name(id: String) -> String:
    var key = quests.get(id, {}).get("key", "")
    return key if key is String and key != "" else id

## A variable's value by code key or ID. Unknown variables read as 0.
func get_var(key_or_id: String) -> float:
    var id := _variable_id(key_or_id)
    if id.is_empty():
        push_warning("Script Orchard: unknown variable " + key_or_id)
        return 0.0
    return float(values.get(id, 0))

## Changes a variable, emits variable_changed and applies quest failure rules.
func set_var(key_or_id: String, value: float) -> bool:
    last_error = ""
    var id := _variable_id(key_or_id)
    if id.is_empty():
        return _fail("Unknown variable " + key_or_id + ".")
    var before := values.duplicate()
    values[id] = value
    var lost := _failures()
    _announce(before)
    for key in lost:
        quest_failed.emit(_quest_name(key))
    return true

func add_var(key_or_id: String, amount: float) -> bool:
    var id := _variable_id(key_or_id)
    if id.is_empty():
        return _fail("Unknown variable " + key_or_id + ".")
    return set_var(id, float(values.get(id, 0)) + amount)

func is_quest_done(key_or_id: String) -> bool:
    return completed.has(_quest_id(key_or_id))

func is_quest_failed(key_or_id: String) -> bool:
    return failed.has(_quest_id(key_or_id))

## "completed", "failed", "open", or "" for an unknown quest.
func quest_state(key_or_id: String) -> String:
    var id := _quest_id(key_or_id)
    if id.is_empty():
        return ""
    if completed.has(id):
        return "completed"
    return "failed" if failed.has(id) else "open"

func inventory() -> Dictionary:
    var items := {}
    for key in variable_info:
        if variable_info[key].get("kind") == "Item" and values[key] > 0:
            items[key] = values[key]
    return items

func knows(character_id: String, fact_id: String) -> bool:
    var item: Dictionary = variable_info.get(fact_id, {})
    return item.get("kind") == "Knowledge" and item.get("character") == character_id and values.get(fact_id, 0) > 0

# Failure rules are permanent. Returns the quests that failed just now.
func _failures() -> Array[String]:
    var lost: Array[String] = []
    for key in quests:
        var rules: Array = quests[key].get("failure", [])
        if not completed.has(key) and not failed.has(key) and rules.size() and _meets(rules):
            failed[key] = true
            lost.append(key)
    return lost

func enter(key: String) -> bool:
    last_error = ""
    var dest: String = entry_points.get(key, key)
    if not lines.has(dest):
        return _fail("Unknown start " + key + ".")
    if not _meets(lines[dest].get("requirements", [])):
        return _fail("The requirements of " + key + " are not met.")
    at = dest
    line_started.emit(at)
    return true

func trigger(event: String) -> bool:
    for key in lines:
        if event != "" and lines[key].get("trigger") == event and enter(key): return true
    return _fail("No available line answers " + event + ".")

func present(place: String, hour: int) -> Array:
    var result := []
    for slot in schedule:
        var active: bool = (hour >= slot.from and hour < slot.until) if slot.from < slot.until else (hour >= slot.from or hour < slot.until)
        if active and slot.place == place: result.append(slot)
    return result

## A save game. Keep it as is: restore() accepts it after story updates.
func snapshot() -> Dictionary:
    return {"format": SAVE_FORMAT, "revision": revision, "at": at, "values": values.duplicate(),
        "done": completed.keys(), "failed": failed.keys()}

## Loads a snapshot(), also from an older export of the story. New variables
## start at their initial value. Unknown variables and quests are skipped
## with a warning. A deleted line leaves the player outside a conversation.
## Only malformed data is rejected; last_error says why.
func restore(data: Dictionary) -> bool:
    last_error = ""
    var saved = data.get("values")
    var done = data.get("done", [])
    var lost = data.get("failed", [])
    var where = data.get("at", "")
    if not saved is Dictionary or not done is Array or not lost is Array or not where is String:
        return _fail("This is not a Script Orchard save.")
    var format = data.get("format", 1)
    if typeof(format) not in [TYPE_INT, TYPE_FLOAT] or int(format) > SAVE_FORMAT:
        return _fail("This save needs a newer Script Orchard runtime.")
    var next := initial.duplicate()
    for key in saved:
        var id := _variable_id(str(key))
        if id.is_empty():
            push_warning("Script Orchard: skipping unknown variable %s in a save." % key)
            continue
        if typeof(saved[key]) not in [TYPE_INT, TYPE_FLOAT]:
            return _fail("Variable %s in the save is not a number." % key)
        next[id] = saved[key]
    var next_done := {}
    var next_failed := {}
    if not _saved_quests(done, next_done) or not _saved_quests(lost, next_failed):
        return false
    for key in next_done:
        if next_failed.has(key):
            return _fail("Quest %s is both completed and failed in the save." % key)
    if where != "" and not lines.has(where):
        push_warning("Script Orchard: the saved line %s no longer exists. Resuming outside a conversation." % where)
        where = ""
    at = where
    values = next
    completed = next_done
    failed = next_failed
    _failures()
    return true

func _saved_quests(list: Array, into: Dictionary) -> bool:
    for key in list:
        if not key is String:
            return _fail("Quest IDs in the save must be text.")
        var id := _quest_id(key)
        if id.is_empty():
            push_warning("Script Orchard: skipping unknown quest %s in a save." % key)
            continue
        into[id] = true
    return true
